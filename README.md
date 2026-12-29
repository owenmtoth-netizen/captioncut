# CaptionCut

CaptionCut is a free web app that turns one video into **15–35 second clips with captions burned into the picture**. By default a clip is a **vertical 1080×1920** short-video file in **full-frame fill** shape (the whole sharp picture centered over a blurred copy, so landscape videos keep their full width) with **word-by-word captions**: up to 3 words on screen at a time, the spoken word in a second colour, in a heavy font with a thick outline, sitting above the app buttons of TikTok, Reels and Shorts. Paste a YouTube link or upload your own video, let CaptionCut **find the best 30 moments**, or say what to look for and choose how many clips you want (3, 10, 20, 30 or a custom count). Render MP4s on your own device, then download clips one by one or all together in one ZIP file. There are no accounts and no paid APIs. Uploaded files never leave your device.

The app itself is client-side: React + Vite for the interface, `ffmpeg.wasm` for cutting/encoding, `fflate` for ZIP files, and bundled TrueType fonts for the captions. A small Node server (`server/index.mjs`) is included for YouTube links. It uses `yt-dlp` and `ffmpeg` to fetch and merge the video and captions, then sends one MP4 to the browser. Without a server, the app falls back to free public Piped relays. In both cases, clipping and rendering run on your device. See [YouTube links: what works and what does not](#youtube-links-what-works-and-what-does-not) and [The YouTube server](#the-youtube-server).

---

## What it does

1. **Add a video.** Paste a YouTube link (watch, youtu.be, Shorts or live form), or drag and drop / pick an MP4, MOV, M4V or WebM. Uploaded files never leave the device.
2. **Pick the best moments or search.** With a YouTube transcript, **Find the best 30 moments** ranks the transcript and picks up to 30 separate clips below 35 seconds, with captions from the transcript. You can also answer “What should we look for in this video?” to search by word, or split evenly by clip length (15–35 s) or by number of clips (presets 3, 5, 10, 20 and 30, plus a custom count). Then trim, add, delete and edit clips and captions.
3. **Choose font and style.** The default look is the short-video caption style: word-by-word captions with the spoken word highlighted (on/off), pick from 8 bundled fonts, then set size, UPPERCASE, text colour, spoken-word colour, outline, background box and position.
4. **Render, download all, share.** Encode clips on-device as H.264/AAC MP4s in **vertical 9:16 full frame** (1080×1920, full picture over a blurred fill copy), **vertical 9:16 center crop** (1080×1920) or **original ratio** (up to 1280 px on the long side). All clips sit in one **clip library** grid, with **Download MP4** and **Share** on each card and a **Download all (.zip)** button for every rendered clip. The page also shows short posting steps for TikTok, Instagram Reels and YouTube Shorts.

Clips shorter than 15 seconds are not allowed, and a video under 15 seconds is rejected with a clear message. A 76-second video at the default 30-second target becomes 3 clips of 25.3 seconds. For 20 clips the video must be at least 5:00 long; for 30 clips, at least 7:30. Long videos also have a minimum count so no clip is longer than 35 seconds (for example, a 10:20 video allows 18–41 clips, so the 20 and 30 presets are enabled and 3, 5 and 10 are disabled with an explanation).

### YouTube links: what works and what does not

- Paste a link and CaptionCut first asks the connected **CaptionCut YouTube server** (`/api/youtube/info`, then `/api/youtube/media`). The server uses `yt-dlp` to resolve the link, merges the video and audio into one MP4 with `ffmpeg`, and sends the MP4 and WebVTT captions to the browser. No paid API or API key is used.
- If no server answers (for example on a static host, or when the server fails), the browser tries free public **Piped** API mirrors. The relays are run by volunteers, can be slow or offline, and YouTube blocks many of them. When every option fails, the app says so plainly and never pretends the link worked.
- **YouTube still adds sign-in checks.** In testing on 27 December 2026, `yt-dlp` on this cloud server loaded `https://www.youtube.com/watch?v=dQw4w9WgXcQ` at 1280×720 with a manual English transcript. A TED talk (`iG9CE55wbtY`) first got “Sign in to confirm you're not a bot”; after adding real YouTube cookies in `YT_COOKIES`, that talk loaded too. YouTube blocks many data-centre IP addresses, so a server on your own computer or home network is often more likely to work than one on a cloud host. You can give the server YouTube cookies (see `YT_COOKIES` below). Cookies belong to an account; use them only in ways that follow YouTube's terms, and note that automated access can put that account at risk.
- If a link still fails, download the video with a tool you trust **only if you own it or have permission to use it**, then use **Upload a file**. CaptionCut does not bypass YouTube's blocks.
- The connected server (or the relay) sees the YouTube link. Uploaded files never go to the server or any relay.
- Only finished videos work (live streams and premieres are rejected). The video must be at least 15 seconds and under 500 MB. Piped relays usually offer a single combined MP4 stream, often 360p. The server picks the highest **H.264 (AVC)** MP4 video + M4A audio up to `YT_MAX_HEIGHT` (default 1080p) whose estimated size fits under 500 MB, merges them with ffmpeg, and caches the result for `YT_CACHE_TTL_MINUTES` (default 30). When YouTube offers several audio tracks (for example auto-dubs), the server uses an English audio track: an explicit English track first (preferring the original/default track, then a track without DRC), and untagged audio only when YouTube declares the video language as English. Combined MP4 streams with non-English audio are skipped. If the server cannot find an English audio track, the link is rejected with HTTP 422 `NOT_ENGLISH` and the page shows that message; it does not try public relays. Uploaded files and typed scripts are not language-checked. The server skips AV1 and VP9 video because the browser ffmpeg engine cannot reliably decode AV1 (in testing, an AV1 stream failed in the browser with an AV1 decode error). Some older videos have H.264 only at a low resolution: the TED talk offered AI-upscaled AV1 up to 720p, but H.264 only at 320×240, so CaptionCut used 320×240. If the merged file is over 500 MB, the link is rejected with an explanation.
- Subtitles are fetched from YouTube's caption tracks as WebVTT, through the server or the relay. Only English tracks are used: manual English tracks come before auto-generated English tracks (up to 4 tracks). The app never falls back to another language. Bracketed cues such as `[Music]` and `[Applause]`, and music-note symbols, are removed so they do not show as missing glyphs in caption fonts. If no English caption track is found, the video still loads, with no transcript.
- **Transcript matching is word-based, not AI.** The answer is split into keywords, with common question words removed and a small stemmer so “price”, “pricing” and “prices” can match. Every transcript line containing a keyword becomes a candidate moment. The app picks up to the requested number of non-overlapping clips, each 15–35 seconds long and placed around a matching line, with captions built from the transcript cues in that window. Each clip records why it was chosen (for example `Around 0:43 · matched "never", "gonna", "give", "up"`). Fewer matches or overlapping moments can produce fewer clips than asked; the app reports this.
- **Best 30 moments (no question needed).** With an English transcript, **Find the best N moments** ranks the whole transcript and picks up to 30 non-overlapping clips. Each clip is 15–34.5 seconds long, so every clip stays below the 35 second limit. The ranker scores text and timing cues: hooks (“wait”, “look”, “here’s”, “turns out”), questions, reactions (“oh my god”, “no way”, “what the hell”), strong words, direct address (“you”, “bro”, “chat”), numbers, repeated words, ALL-CAPS words, rare words, fast speech, and `[laughter]`, `[screaming]` or `[applause]` tags when the caption track has them. It then picks the highest-scoring set of separate windows and ranks them strongest first, so Clip 1 is the top pick. Each clip records its strongest cue in the reason (for example `Top moment 1 of 30 · hook at 37:54: “Oh my god. I had 10 kills, bro.” · question, reaction, direct address`). Windows start and end on caption boundaries; the finder reaches back up to 8 seconds to avoid starting on a lowercase continuation line and pulls the end back to a complete sentence when that costs at most 5 seconds. YouTube’s `>>` speaker marks are removed from transcript captions. Thirty clips of at least 15 seconds need a video of at least 7:30; shorter videos get as many as fit, and the app says why. This is a text heuristic, not AI, and it does not listen to audio. On the 38:33 `zbQfkoSfspY` transcript, it picked 30 clips of 25.8–32.6 seconds in about 50 ms.
- Finding moments replaces all current clips and their captions. If the project already has captions, the app asks for confirmation first.
- **No AI and no private listening:** transcripts only come from the caption track that YouTube supplies, through the server or the relay. Uploaded videos have no transcript, so the question stays a checklist and **Clip from here** lets you add a clip around the current preview moment.

### Honest notes about captions

- **CaptionCut does not use speech recognition.** It does not listen to your video. For a YouTube link with an English caption track, the English transcript (manual preferred over auto-generated) supplies the words and timing when you use **Find the best moments** or **Search these words**. For everything else, you type or paste a script for each clip; the app splits it into short chunks (up to 7 words or 42 characters), keeps line breaks as caption boundaries, and spreads the captions across the clip in proportion to word count.
- You can edit each caption's text, start and end time by hand. The app warns when captions overlap.
- The live preview, the caption editor and the burned-in video use the same font files and style values.
- Automatic, reliable speech transcription in every browser was judged too heavy and fragile for a zero-cost static app, so the app is explicit about being a text-timing editor instead.

### Honest notes about sharing and posting

- **Share** uses the Web Share API with an MP4 file when the browser supports file sharing (`navigator.share` + `navigator.canShare`). Many phones support it; many desktop browsers do not. If file sharing is not available, the app says so and points you to Download MP4.
- CaptionCut **does not post to TikTok, Instagram or YouTube for you**. Posting automatically needs each platform's account and API, which is not free. The posting guide gives the current manual steps and links to each official upload page.

### Honest notes about limits

- Source files (uploaded or fetched from YouTube) must be **under 500 MB** and **at least 15 seconds**.
- You get a memory warning in the editor when a video is **over 150 MB, over 3 minutes, or above 1080p**. The render step adds a warning when a project has **8 or more clips**. Very large, long or many-clip projects can exhaust browser memory. Keep the tab open and reload if needed.
- YouTube link loading depends on YouTube's bot checks, and it may stop working without notice. A cloud server can be blocked even when the app itself works; add cookies or upload the file. Link loading adds server or relay time before editing: in testing, the server took about 4.1 s to read a link and 4.9 s to fetch and merge the 213 s video at 720p (28.6 MB) on the first request; cached repeats were immediate. With real cookies, the 1203 s TED talk took about 5.5–9 s to read and 15.7 s to fetch and merge 28.1 MB at 320×240, and one 29.4 s vertical clip rendered in 68 s. On Render's free plan, the first uncached TED load took about 48 s to read and 55 s to fetch and merge; cached repeats were fast. Free relays loaded a 360p file in 3–14 s when they worked. Piped relays can only use a progressive MP4, so their source is often 360p. The server selects only H.264 video, so old videos that offer H.264 only at a low resolution produce a softer vertical clip.
- Rendering uses the **single-thread ffmpeg.wasm core** so it works on any static host without special cross-origin headers. Speed depends on your device. In testing, a 15 s clip at 640×360 finished in 12.5 s and a 16 s clip at 480×270 finished in 10.7 s, both including the 32 MB engine download. A 25.3 s 720×1280 clip (old settings) took about 68 s on a cloud CPU. With the new 1080×1920 settings, a 25.3 s clip with word-by-word captions took **95 s** on the same class of cloud CPU and produced a 5.7 MB file. Slower computers and phones will take longer, and big batches of 1080p clips take a long time.
- **Download all (.zip)** builds the ZIP in browser memory with `fflate` at store level (MP4s are already compressed). It includes only clips that have been rendered. Packing 20 clips (19.5 MB) took about 0.8 s in testing; very large batches use extra memory for the archive.
- The engine (about 32 MB) is downloaded once per page session from this site's own `/vendor/ffmpeg/` folder. It is not fetched from a CDN.
- Previews need your browser to be able to play the source video. MP4 (H.264) and WebM are the safest inputs.
- Rendered files and clips live in the current tab only. Reloading the page resets the project. Download the clips you want to keep.
- The UI and rendering were tested in Chromium. Safari, Firefox and physical phones were not tested in this environment.

---

## Run it locally

**Requirements:** Node.js `20.19+` or `22.12+` (needed by Vite 8), npm, and a modern browser. The project was built with Node 24.22.1. For YouTube links through the server you also need `yt-dlp` and `ffmpeg` on your PATH, or set `YT_DLP_PATH` and `FFMPEG_LOCATION`.

### With the YouTube server (recommended)

```bash
npm install
npm run server:setup   # downloads self-contained yt-dlp (about 41 MB) into server/bin/ (Linux and macOS)
# Make sure ffmpeg is installed: ffmpeg -version
npm run build
npm start              # app + API at http://localhost:8787
```

Open <http://localhost:8787>. The Paste YouTube link tab shows “The CaptionCut YouTube server is connected”. The server serves `dist/` and the API from the same origin.

For development with hot reload:

```bash
npm run server   # API on http://localhost:8787
npm run dev      # Vite app on http://localhost:3000; /api is proxied to port 8787
```

- `server/bin/` is git-ignored. `yt-dlp` updates often; run `npm run server:setup` again to refresh it.
- On Windows, download `yt-dlp.exe` from GitHub Releases and set `YT_DLP_PATH` to its path. The setup script supports Linux and macOS.
- `npm install` runs a small `postinstall` script that copies the ffmpeg.wasm worker, core and WASM file into `public/vendor/ffmpeg/`. The dev, build and preview scripts also copy them before running, so the app never depends on a CDN.
- Want a test video? Run `npm run test:video` to create `test-assets/test-video.mp4` (76 seconds, 640×360, H.264 + AAC, generated with ffmpeg). A copy is already included in `test-assets/`. The generator needs `ffmpeg` on your PATH.

### Static app only

```bash
npm run build      # typecheck + Vite production build into dist/
npm run preview    # serves dist/ at http://localhost:4173 (proxies /api to 8787 if a server runs)
```

`npm run build` was confirmed to pass with no TypeScript errors. The production output is a plain folder (`dist/`) of about 34 MB, mostly the ffmpeg.wasm engine. Without the Node server, YouTube links use free Piped relays and may fail often.

---

## The YouTube server

`server/index.mjs` is a small Node 20+ HTTP server with no npm dependencies. It serves `dist/` and these endpoints:

| Endpoint | What it does |
| --- | --- |
| `GET /api/health` | Reports whether `yt-dlp` and `ffmpeg` are ready, the max height and the 500 MB limit. The app uses it to show whether a server is connected. |
| `GET /api/youtube/info?v=<id>` | Reads the video with `yt-dlp --dump-single-json` (cached 10 minutes). Returns title, uploader, duration, chosen stream size/height, `audioLanguage`, the merged-MP4 URL and up to 4 English WebVTT caption tracks (non-English tracks are not returned). Clear JSON errors for blocked, bad cookies, unavailable, live, too-short, no English audio (`NOT_ENGLISH`) and no-stream cases. |
| `GET /api/youtube/media?v=<id>` | Prepares the MP4 once (per-video lock), caches it under `YT_CACHE_DIR`, then streams it with `Content-Length` and Range support (`206`). Cached repeats are served from disk. |
| `GET /api/youtube/subtitles?v=<id>&lang=<code>&auto=0\|1` | Proxies the chosen WebVTT caption track from YouTube. |

- A request for `/api/youtube/media` waits until `yt-dlp` and `ffmpeg` finish merging; the browser then downloads the MP4 and checks it. In testing, the 213 s test video prepared in about 4.9 s (720p, 28.6 MB) and a Range request returned `206` with 100 bytes.
- The page waits up to **240 s** for `/api/youtube/info`, longer than the server's default 150 s info limit, so a slow first read from a cold Render instance still returns the server's result. The page only tries public relays when the server returns a non-retryable error. (The page previously waited 30 s, so a 48–65 s cold read fell back to failing relays.)
- The server never renders clips. It only reads YouTube, merges, caches and streams. Clipping and caption burn-in still run in the browser with ffmpeg.wasm.
- Only the 11-character video ID from the link is sent to the server. The server validates it before calling `yt-dlp`, and it calls `yt-dlp` without a shell.
- The cache is deleted after `YT_CACHE_TTL_MINUTES` and trimmed to `YT_MAX_CACHE_MB`. The cleanup timer skips files that belong to an active download, so it does not delete yt-dlp's `.part` files during a long fetch. Without that guard, a 330.7 MB, 480p fetch of `zbQfkoSfspY` failed after about 7 minutes on Render with `Unable to rename file: ...f135.mp4.part -> ...f135.mp4` because the 5-minute cleanup timer removed the part file while yt-dlp was still running. Cookies are written to `YT_CACHE_DIR/cookies.txt` with mode 600 and are never logged. The server keeps the cookie jar that `yt-dlp` refreshes while `YT_COOKIES` stays the same, and replaces it only when the secret changes, so rotating login cookies are not overwritten on every request. The jar lives in the cache folder, so a restart or redeploy starts again from the secret. If a secrets store flattens `YT_COOKIES` into one line (for example, replacing line breaks with spaces), the server rebuilds the Netscape cookie rows when the tab fields are intact; unusable data returns `BAD_COOKIES`.
- The server accepts only H.264 (`avc1`) video in an MP4 stream, plus M4A audio, because the browser ffmpeg engine cannot reliably decode AV1 (testing showed an AV1 stream failing with “Your platform doesn't suppport hardware accelerated AV1 decoding”). yt-dlp also needs a JavaScript runtime to solve YouTube signatures when cookies are used; the server passes `--js-runtimes node:<current Node binary>` automatically (Node is already required to run the server).

### Server settings

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `8787` | HTTP port. Render-style hosts set this automatically. |
| `HOST` | `0.0.0.0` | Listen address. |
| `YT_DLP_PATH` | `server/bin/yt-dlp`, then `yt-dlp` on PATH | Path to the yt-dlp binary. |
| `FFMPEG_LOCATION` | ffmpeg on PATH | Passed to `yt-dlp --ffmpeg-location`. Use a folder or a binary path. |
| `YT_MAX_HEIGHT` | `1080` | Highest video height to fetch (144–2160). Lower uses less disk and time; 1080p gives a sharper vertical fill for landscape videos but needs a larger download and more browser memory. |
| `YT_COOKIES` | unset | Contents of a Netscape `cookies.txt` file exported from a YouTube session. The server writes it to a mode-600 file and passes `--cookies`. It keeps cookies that `yt-dlp` rotates in that file until `YT_COOKIES` itself changes. A value whose line breaks were flattened to spaces is rebuilt when possible; unusable data returns `BAD_COOKIES`. |
| `YT_COOKIES_FILE` | unset | Path to an existing `cookies.txt` file instead of `YT_COOKIES`. |
| `YT_PROXY` | unset | Optional proxy URL passed to `yt-dlp --proxy`. |
| `YT_EXTRACTOR_ARGS` | unset | Extra `yt-dlp --extractor-args` value, for advanced use. |
| `YT_CACHE_DIR` | `<tmp>/captioncut-youtube` | Folder for merged MP4s and cookies. |
| `YT_CACHE_TTL_MINUTES` | `30` | How long a merged MP4 is reused. |
| `YT_MAX_CACHE_MB` | `1536` | Cache size limit; oldest files are removed first. |
| `YT_PREPARE_TIMEOUT_SECONDS` | `600` | Max time for `yt-dlp` to fetch and merge one video. |
| `YT_INFO_TIMEOUT_SECONDS` | `150` | Max time for `yt-dlp` to read video information. Slow hosts such as Render's free plan can need more than 45 s. |
| `CORS_ORIGIN` | `*` | `Access-Control-Allow-Origin` for the API. Set it to your app origin if you host the API separately. |
| `VITE_YOUTUBE_API_BASE` (build-time) | empty | Set when the static app and the server are on different origins (for example `https://api.example.com`). When empty, the app calls `/api/...` on its own origin. |

**How to get cookies:** export `cookies.txt` in Netscape format from a browser where you are signed in to YouTube, using a cookie-export extension you trust. Put the file contents in `YT_COOKIES` (or mount the file and set `YT_COOKIES_FILE`). Cookies do not guarantee that YouTube's checks pass, and they expire. A cookie file that no longer opens YouTube's account page is logged out: export new cookies from a browser where you are signed in. The server does not bypass YouTube's sign-in check. Keep cookies secret: do not commit them or paste them into chat. Use an account you can afford to lose, follow YouTube's terms, and only download videos you own or have permission to use.

---

## Deploy for free

There are two free choices: deploy the app and the YouTube server together as one Render service (YouTube links use your server first), or deploy only the static `dist/` folder (YouTube links use free public relays).

### Live copies today (free, no paid plan)

- **GitHub Pages (static app, always free):** <https://owenmtoth-netizen.github.io/captioncut/>. The whole app, the 32 MB video engine and the fonts are served by GitHub Pages, and clips render on the visitor's device. **Uploads, captions, style and MP4 rendering work here with no server quota.** The Pages build sets `VITE_YOUTUBE_API_BASE` from the repository variable `YOUTUBE_API_BASE` (fallback while it is empty: `https://captioncut.onrender.com`), so YouTube links on the Pages site ask that API server first. While the API server is down they fall back to the free Piped relays, which YouTube mostly blocks (tested 29 Dec 2026: the relay error appears in about 9 s).
- **Hugging Face Space (not usable for free):** tried on 29 Dec 2026 with a real token (`17yehwoa22`): `POST /api/repos/create` answered `402 Payment Required`: “Static Spaces are free for everyone, but hosting Gradio and Docker Spaces on free cpu-basic requires a PRO subscription.” No Space was created, and no paid plan was bought. `scripts/deploy-huggingface.py` stays in the repo but needs a PRO account.
- **Back4App Containers (YouTube API server, LIVE):** <https://captioncut-lbp0g4zp.back4.app> (the user created the app from the dashboard on 29 Dec 2026). The pricing page listed a $0 Free plan (0.25 CPU, 256 MB RAM, 100 GB transfer), but the create screen asked for $5 (user report); the account-free CLI route (`npx @back4app/cli deploy --temporary`) refused from this machine: “Temporary accounts are not available.” `node scripts/point-pages-at-api.mjs https://captioncut-lbp0g4zp.back4.app` set the repository variable `YOUTUBE_API_BASE` and re-ran Pages (run #29, success); the live Pages site now sends YouTube links to this app. **Tested live on 29 Dec 2026 from the Pages site:** `/api/health` gave `ytDlp 2026.12.12`, `ffmpeg true`, `maxHeight 1080`; link `dQw4w9WgXcQ` opened the editor in 5 s, read 59 caption lines and picked 3 best-moment clips (16.9–20.6 s); clip 1 rendered in the browser to 9,785,780 bytes, 18.8 s, H.264 High 1080×1920 30 fps, AAC-LC 48 kHz stereo 193 kbps, −13.7 LUFS; a frame shows the sharp full-frame picture with blurred fill and the yellow word highlight. The 84,426,490-byte 1080p merge fit in the 256 MB container (first byte after about 34 s; Range requests work). **Limits:** some videos (`vdBPLJK_OeQ`, `jNQXAC9IVRw`) still get YouTube's sign-in check from the Back4App address (`502 YOUTUBE_BLOCKED`). Back4App limits one environment variable value to 1000 characters (user report, 29 Dec 2026), and the cookie text is about 3,600 characters. The server now accepts two ways around that: `YT_COOKIES_URL` (an https address that returns the cookie text, for example the Raw link of a secret GitHub gist; fetched when needed and cached), or `YT_COOKIES` followed by `YT_COOKIES_2` … `YT_COOKIES_9` (each part 1000 characters or less, joined in order with no separator). `/api/health` returns `"cookies": true` when any of these is set. **Local checks on 29 Dec 2026:** chunked variables reached yt-dlp; a URL-loaded dummy cookie file was fetched and used; a bad URL gives `502 COOKIES_URL_FAILED`. **The stored cookie text (`YTCOOKIES1`) is signed out now:** with it, `https://www.youtube.com/account` goes to the sign-in page, the home page shows `"LOGGED_IN":false`, and yt-dlp still got the sign-in check for `vdBPLJK_OeQ` from this machine. **Cookies added on 29 Dec 2026 (later that day):** the Back4App app now has `YT_COOKIES_URL` set with fresh cookies; `/api/health` returns `"cookies": true`. The sign-in check for `vdBPLJK_OeQ` is gone: `/api/youtube/info` returns 1080p, 19:19, English auto captions, and `/api/youtube/subtitles` returns the captions. **But the media download for that video fails:** `/api/youtube/media?v=vdBPLJK_OeQ` (218,723,305 bytes at 1080p) returns `502 YTDLP_FAILED` after about 52 s, so on the live Pages site `vdBPLJK_OeQ` now stops at the file download with “The YouTube server could not load this video”. Smaller videos work: `dQw4w9WgXcQ` (84.4 MB) and `JGwWNGJdvx8` (57.7 MB) download and play. The cause is not in the visible API answer; likely the 256 MB container's disk or memory limit. Next check: read the `[yt-dlp media vdBPLJK_OeQ]` line in the Back4App Running Logs, or try `YT_MAX_HEIGHT=720`. **Live Pages test with cookies (29 Dec 2026):** link `JGwWNGJdvx8` opened the editor in 4 s, read 81 caption lines, picked 8 best-moment clips (15.2–32.0 s), and clip 1 rendered to 9,766,337 bytes, 32.0 s, H.264 High 1080×1920 30 fps, AAC-LC 48 kHz stereo 196 kbps, −14.5 LUFS; frame checked (sharp picture, blurred fill). Saved as `test-artifacts/b4a-clip-shape.mp4`. **720p test (29 Dec 2026, later):** `YT_MAX_HEIGHT=720` was set on Back4App (`/api/health` → `maxHeight: 720`). `vdBPLJK_OeQ` then became 92,130,310 bytes at 720p; the first media request hit Back4App's 90-second gateway timeout (HTML 504) while the server kept fetching, and the finished file (92,479,058 bytes) appeared in the cache about two minutes later. `vdBPLJK_OeQ` then opened on the live Pages site in 7 s with 430 caption lines. The page now retries the server media request up to five times when a proxy sends a non-JSON error (commit `bdb60c9`, Pages run #34). **Then the Back4App app went down:** from 23:39 UTC every path (`/api/health`, `/`, `/api/youtube/*`) returns CloudFront `404 not found` for over a minute, including during the next test (`Ks-_Mh1QhMc`, 21 min, 136 MB at 720p, not cached). Cause unknown from here; it needs a check in the Back4App dashboard (app status, Running Logs, restart/redeploy). The retry code is pushed but not yet seen working on the live site. While the app is down, YouTube links on Pages fall back to the blocked relays and fail. After the user’s redeploy the old address still returned 404 for over three minutes (23:48–23:52 UTC), and `npx @back4app/cli deploy --temporary` still said “Temporary accounts are not available”. The server now also accepts `YT_MAX_CACHE_MB` below 500 (minimum 64) and removes older cached videos before a download when the new file would not fit (commit after `6c96dbb`); set `YT_MAX_CACHE_MB=130` on a small container so one 720p video is cached at a time. A new Back4App app must be created in the user’s dashboard; then run `node scripts/point-pages-at-api.mjs <new-url>`.
- **Render (YouTube API server):** <https://captioncut.onrender.com> was **suspended on 29 Dec 2026 for “Monthly Quota Exceeded”** on the free plan. Render's API replies `cannot deploy suspended service`, and its resume call is refused for this type of suspension, so no deploy can go live until the monthly free quota resets (usually the 1st of the month) or the workspace changes plan. Static files no longer come from Render once visitors use the Pages URL, which cuts Render's bandwidth use to YouTube API calls only.
- **Local server (free, full YouTube support):** `npm start` on your own computer. Home network addresses are often less blocked by YouTube than cloud hosts.

### Option A — Render Web Service (app + YouTube server)

A `Dockerfile` is included. It installs Node 22, ffmpeg and the self-contained `yt-dlp_linux` binary (no Python needed), builds the app, and runs `server/index.mjs`.

1. Push this project to a GitHub or GitLab repository.
2. In Render, choose **New → Web Service** and connect the repository.
3. Language/runtime: **Docker**. Render uses the included `Dockerfile`; the server listens on the `PORT` Render provides (the image defaults to `10000`).
4. Health check path: `/api/health`.
5. Add environment variables if needed: `YT_COOKIES` (optional), `YT_MAX_HEIGHT` (optional, default 1080).
6. Deploy and open the service URL. The app and `/api` share the same origin, so no extra settings are needed.
7. Free instances sleep after inactivity. The first visit and the first video load will be slower.
8. **Auto-deploy on push:** if you create the service from a public Git URL (as this deployment did), Render cannot attach a GitHub webhook, so Render's Auto-Deploy setting has no effect. Either connect the repo through Render's GitHub App, or use the included `.github/workflows/deploy-render.yml`: add an Actions secret named `RENDER_API_KEY` in the GitHub repo, set `RENDER_SERVICE_ID` in the workflow to your service ID, and each push to `main` will trigger a deploy.

> The app and YouTube server are deployed on Render at <https://captioncut.onrender.com> (free plan, Oregon, Docker). The source is at <https://github.com/owenmtoth-netizen/captioncut>. Free instances sleep after inactivity, and the free CPU is slow: the first uncached TED link took about 48 s to read and 55 s to fetch and merge 28.1 MB; cached repeats were fast. Render servers use data-centre IPs, so YouTube may ask for a sign-in check; `YT_COOKIES` is set on this service. Add it as an environment variable in Render if you deploy your own copy. Render's built-in auto-deploy does not work for a service created from a public Git URL; it needs Render's GitHub App connection. This repo includes `.github/workflows/deploy-render.yml`, which calls the Render API to deploy each commit pushed to `main` using the repository Actions secret `RENDER_API_KEY` (set) and service ID `srv-dcooneqvcj2c7396mijg`. GitHub Actions runs it on every push to `main`.

### Option B — Netlify Drop (quickest, static only)

1. Run `npm run build`.
2. Open <https://app.netlify.com/drop>, sign in if Netlify asks, and drag the whole `dist/` folder onto the page.
3. Netlify gives you a free HTTPS URL and keeps the site in your Netlify account.

A `netlify.toml` is included if you connect a Git repository instead: build command `npm run build`, publish directory `dist`.

### Option C — Cloudflare Pages

1. Push this folder to a GitHub or GitLab repository.
2. In the Cloudflare dashboard, go to **Workers & Pages → Create → Pages → Connect to Git**.
3. Choose the repository and use these settings:
   - Framework preset: **Vite** (or None)
   - Build command: `npm run build`
   - Build output directory: `dist`
   - Node version: 20.19 or newer (for example `22`)
4. Save and deploy. Cloudflare serves `.wasm` with the correct type automatically.

### Option E — Back4App Containers (free Docker host, no credit card)

Free plan: $0 per container per month, 0.25 CPU, 256 MB RAM, 100 GB transfer, USA region, Dockerfile deploy from GitHub. The app URL is `https://<app>-<user>.b4a.run`.

1. Make a free account at <https://www.back4app.com/signup> (GitHub or email; the page says “No credit card required”).
2. Open **Containers → Create a new app**, connect GitHub with the **Back4App Containers** GitHub App and select `owenmtoth-netizen/captioncut`.
3. Name it `captioncut`, branch `main`, root `/` (the `Dockerfile` is at the repo root), and add environment variable `YT_COOKIES` (cookie text, same value as on Render) if YouTube asks for a sign-in check. Create the app and wait for the build.
4. Copy the app URL from the dashboard (Actions → URL) and run `node scripts/point-pages-at-api.mjs <app-url>`. It sets `YOUTUBE_API_BASE` on GitHub, re-runs the Pages workflow and checks the live site.

The free container has only 256 MB RAM. yt-dlp and the ffmpeg stream-copy merge should fit; if a 1080p fetch runs out of memory, set `YT_MAX_HEIGHT=720` in the app environment variables.

### Option F — Hugging Face Space (needs paid PRO for Docker Spaces)

Hugging Face answered `402 Payment Required` on 29 Dec 2026: “Static Spaces are free for everyone, but hosting Gradio and Docker Spaces on free cpu-basic requires a PRO subscription.” `scripts/deploy-huggingface.py` and `deploy/huggingface/README.md` remain for PRO accounts.

### Option D — GitHub Pages

1. Push the project to a GitHub repository with the default branch named `main`.
2. In the repository, open **Settings → Pages → Build and deployment** and set **Source** to **GitHub Actions**.
3. The included workflow at `.github/workflows/deploy-pages.yml` builds and deploys on every push to `main`. You can also run it manually from the Actions tab.
4. Your site will be at `https://<your-user>.github.io/<repository>/`.

Vite uses `base: "./"`, and the app resolves its fonts and engine files relative to the page, so the build also works from a sub-folder such as a GitHub Pages project site. `public/.nojekyll` is included so Pages serves every file.

> GitHub Pages is live at <https://owenmtoth-netizen.github.io/captioncut/> (deployed by workflow run #25 on 29 Dec 2026 from commit `bf04d79`; Pages had to be enabled first with `POST /repos/.../pages {build_type: "workflow"}`, because the earlier runs failed at “Configure GitHub Pages” with no Pages site). Static hosts (Options B–D) have no `/api` of their own, so YouTube links there use the server named in `VITE_YOUTUBE_API_BASE` (the Pages workflow sets it to the Render API) or the free Piped relays.

---

## How to use CaptionCut

1. **Add a video** — use the **Upload a file** tab to drop or pick a video, or the **Paste YouTube link** tab to load a YouTube link. If a file is too short, unreadable, the wrong type or over 500 MB, an error explains why. YouTube links show loading progress, can be cancelled, and show a plain error with an upload fallback. The note under the link field says whether a CaptionCut YouTube server is connected or whether free public relays are used.
2. **Clips & captions**
   - **What should we look for in this video?** With a transcript, **Find the best moments** ranks the whole transcript and replaces the clips with up to 30 separate clips of 15–34.5 seconds, with captions from the transcript. Each clip starts and ends on a full sentence: it ends right after the payoff sentence and starts at the nearest earlier sentence that gives it at least 15 seconds (or at an earlier hook line). Clips keep their own length, weak moments are left out instead of padded, and there is no fixed clip count. The finder always returns at least one clip for a video of 15 seconds or more with a transcript: a flat transcript with no clear stops falls back to plain caption-aligned blocks of 15–30 seconds. Auto-generated captions often have no punctuation; then the finder uses clause boundaries (a content word followed by a clause starter such as “and”, “so” or “he”) and clear pauses as sentence stops, and it never cuts after a dangling word such as “the”, “to”, “his” or “she”. Or type words and press **Search these words** to replace the clips with up to the requested number of transcript-matched clips. Without a transcript, the question stays as a checklist and the best-moments button is hidden.
   - **Clip from here** (under the preview) adds a 30-second clip that starts 3 seconds before the preview's current time, then selects it. Use it while playing or after pausing on a moment you want.
   - **By clip length** shows the target length slider (15–35 s). **By number of clips** shows presets **3, 5, 10, 20, 30** and a custom number field. Presets outside the allowed range for the video are disabled with an explanation. The allowed range keeps every clip 15–35 s: at least `ceil(duration/35)` and at most `floor(duration/15)` clips (capped at 120). The split button reads **Split into N clips** or **Re-split video** and asks for confirmation if you already added captions.
   - **Clip tabs** switch between clips; **Add clip** creates another clip and selects it; **Delete clip** removes it while at least one remains (60 clips is the limit for manual adding).
   - **Start / End sliders** trim the clip. Their min/max values change so the clip always stays 15–35 seconds. Caption times stretch proportionally when the clip length changes.
   - **Script** — paste or type the words for this clip, then click **Split & time captions**. Line breaks stay as caption boundaries. Chunks are up to 7 words / 42 characters, and each caption gets a time slot proportional to its word count. Captions run from the start to the end of the clip.
   - **Add one caption** adds a 2-second manual caption. Edit text, start and end times directly. A warning appears if captions overlap. Times are clamped to the clip.
   - The **live preview** plays only inside the selected clip and shows captions at the right moment. Scrub the preview slider to check any caption. Clips built from a transcript show a “why this clip” note in the preview, editor and library.
3. **Style**
   - **Word-by-word captions** (on by default): each caption is shown as short pages of at most 3 words or 16 characters, and the word being spoken is drawn in the spoken-word colour. Words share the caption's time in proportion to their length; the grouping does not depend on the font, so the live preview and the MP4 match. Turn it off to show full caption lines instead.
   - Spoken-word colour: 6 swatches (yellow `#FFE14D` by default, green, orange, blue, pink, white) plus a custom colour picker.
   - Fonts: **Bebas Neue, Anton, Poppins ExtraBold, Archivo Black, Bangers, Lobster, Playfair Display, Courier Prime** — all bundled in `public/fonts/`. Default: Bebas Neue, 56 px.
   - Text: UPPERCASE on/off, size 28–78 px (relative to a 720 px wide output), 8 colour swatches plus a custom colour picker.
   - Outline: on/off, thickness 1–9, three outline colours. Default: on, 5 px, black.
   - Background box: on/off, opacity 20–100%, four box colours. The box is drawn behind the whole caption block.
   - Position: Bottom (default), Middle or Top. On vertical clips, Bottom places the centre of the caption at 72% of the height, above the app buttons and description.
   - The downloaded file uses the selected bundled TTF directly in ffmpeg's `drawtext` filter, so the burned-in font is the font you chose.
4. **Render & share**
   - Choose **Vertical 9:16 full frame** (default: the whole sharp picture centered over a blurred fill copy; sharpest choice for landscape videos), **Vertical 9:16 center crop** (zooms in on the middle) or **Original ratio**.
   - Click **Render all** or **Render clip N**. **Cancel** stops the current render. Progress shows engine loading, video loading and encoding percent. Errors are shown in plain language.
   - Every clip card sits in one **clip library** grid. When a clip is ready, preview it in its card, click **Download MP4**, or click **Share**. A card that is not rendered shows a **Render clip N** button.
   - **Download all (.zip)** packs every rendered clip plus a `clips.txt` list (source, time ranges, sizes, captions, why each clip was chosen, and the current “look for” answer) into one ZIP file. If only some clips are rendered, the button says so and includes only the rendered clips; render all clips first to include every clip. It is disabled while rendering or while packing.
   - Changing clips, captions, style or shape after rendering clears old results and shows a notice, so you always know to render again.
   - Rendered filenames look like `my-video-clip-01-vertical-20s.mp4`. The ZIP name looks like `my-video-clips.zip`.

### Output format

- Container: MP4 (`mov,mp4,m4a,3gp,3g2,mj2`), fast-start (`moov` before `mdat`).
- Video: H.264 **High** profile, `yuv420p`, 30 fps, CRF 20 with `veryfast` preset (about 1.7 Mbps on a test-pattern source; real footage needs more).
- Audio: AAC-LC, 48 kHz, stereo, 192 kbps, leveled with `loudnorm=I=-14:TP=-1.5:LRA=11`. Short-video apps play at about −14 LUFS, so leveled clips are not quiet next to other posts. If the source has no audio, a silent AAC stereo track is added so the file is always H.264 + AAC.
- Vertical 9:16 full frame (default): **1080×1920**. The whole source picture is scaled to fit the width and centered over a blurred copy of the same frame that fills the rest (the blurred copy is made at 270×480, `boxblur=8:2`, then scaled up). A 16:9 source fills 1080×608 in the middle with sharp 1080 px width; a source that is already 9:16 fills the whole frame. This avoids the soft look of upscaling a narrow 405 px wide center crop.
- Vertical 9:16 center crop: **1080×1920**, center-cropped (wide source loses equal amounts from both sides; a taller-than-9:16 source loses equal amounts from top and bottom). On a 16:9 source the crop is about 405×720 before scaling, so it looks softer than full frame.
- The YouTube server now fetches H.264 video up to 1080p by default (`YT_MAX_HEIGHT=1080`), so a 16:9 source arrives at 1920×1080 and the full-frame layout keeps its full 1080 px width. Lower `YT_MAX_HEIGHT` (for example 720) on a small server to cut download size and time.
- Original ratio: keeps the source shape, scaled down only if needed so the long side is 1280 px or less.
- Why this format: 1080×1920 vertical is the full-screen shape that TikTok, Instagram Reels and YouTube Shorts show, and short caps with a highlighted spoken word are the look most clips in those feeds use. Note: these format rules and the platform payout rules in the posting guide were **not re-checked online on 29 December 2026**, because web search and page fetch were unavailable. Check the current rules on each platform before you depend on them.
- TikTok's Creator Rewards program is reported to pay only for videos **over 1 minute**. CaptionCut clips are 15–35 seconds, so they fit Shorts, Reels and normal TikTok posting, not that program.

---

## Verification performed

Tests were run on **27–28 December 2026** against the **production build** (`npm run build`) in **headless Chromium 161**. The browser checks used `npm run preview` on port 3000, which proxies `/api` to the Node server on port 8787; API checks used direct HTTP requests to the Node server. Checks used 500 px and 1280 px viewport widths. A 390 px screenshot attempt was not usable because the embedded browser would not shrink its layout below 485 px; true 390 px phone layout was not verified. The video files below are in `test-artifacts/` in the working folder.

Test videos:

- `test-assets/test-video.mp4` — 76.0 s, 640×360, 30 fps, H.264 + AAC, made with ffmpeg's `testsrc2` and a sine tone.
- `test-assets/test-video-long.mp4` — 620.0 s (10:20), 320×180, 15 fps, H.264 + AAC, same test pattern, used for the 20/30 clip tests.

**Dockerfile check:** no Docker daemon is available on this machine. The Dockerfile steps were run with `udocker` 1.3.17 (a user-space container runner) in a real `node:22-bookworm-slim` rootfs, not with a local Docker build. This caught a real problem: the general `yt-dlp` download is a Python script, but the Node image has no Python. The Dockerfile and setup script now download the self-contained `yt-dlp_linux` build (41.4 MB). The first live Render Docker build then caught a second Dockerfile problem: `npm ci` ran the postinstall script before `scripts/copy-ffmpeg-assets.mjs` was copied into the image (`MODULE_NOT_FOUND`). The Dockerfile now copies that script before `npm ci`; hadolint still exits 0, and the next Render build reached `live`.

**Cookies check:** real signed-in YouTube cookies were added later on 27 December 2026 and passed YouTube's sign-in check for the TED link; see the rows below. The dummy-cookie checks above still apply to invalid data.

| Check | Result |
| --- | --- |
| Upload validation | A `.txt` file was rejected as "does not look like a video"; a `.json` file was rejected with the same message after the source-tab redesign. |
| Auto-split | Default target 30 s → 3 clips of 25.3 s. Target 20 s → 4 clips of 19.0 s. Each clip stayed inside 15–35 s. |
| Question panel | The “What should we look for in this video?” question appears in Step 2 for uploaded videos (no transcript → checklist hint) and for YouTube links with captions. |
| YouTube link loading | `dQw4w9WgXcQ` (watch link, and again as `https://youtu.be/dQw4w9WgXcQ`) loaded in 3.2–13.9 s through `api.piped.private.coffee`: 640×360, 213.04 s, manual English transcript with 59 cleaned lines. The error state for a non-YouTube link works. |
| YouTube blocked link (relays only, before the server) | A TED talk (`iG9CE55wbtY`) failed in 6.4 s with the honest “YouTube is blocking free relays… upload the video file” message; no editor was opened and nothing was faked. |
| YouTube server health | `server/index.mjs` on port 8787 started with `yt-dlp 2026.12.12` and ffmpeg found. `/api/health` returned `{"ok":true,"service":"captioncut-youtube","ytDlp":"2026.12.12","ffmpeg":true,"maxHeight":720,"maxVideoMB":500}`. The app, served by `npm run preview` with `/api` proxied to port 8787, showed “The CaptionCut YouTube server is connected”. |
| Server info and errors | `/api/youtube/info?v=dQw4w9WgXcQ` returned HTTP 200 in 4.1 s: 1280×720, 213 s, size estimate 29.9 MB, and 4 caption tracks (manual English first). An invalid ID returned HTTP 400. `/api/youtube/info?v=iG9CE55wbtY` returned HTTP 502 `YOUTUBE_BLOCKED` in 3.6 s with a plain server-blocked message. |
| Server captions | Manual English VTT returned 4,263 bytes and auto-generated English VTT returned 14,807 bytes, both `text/vtt`. In the app, the manual track gave “Transcript ready” and supplied the captions for the clips below. |
| Server media and Range | First request for `/api/youtube/media?v=dQw4w9WgXcQ` selected format `136+140` (720p, merged) and finished in 4.9 s, returning a 29,969,206-byte MP4. ffprobe: H.264 1280×720 at 25 fps + AAC, 213.09 s. A `Range: bytes=0-99` request returned HTTP 206 with `Content-Range: bytes 0-99/29969206` and 100 bytes; a cached repeat was served immediately. |
| Browser load through server | Pasting the watch link into the app showed “Asking the CaptionCut YouTube server for this video…”, downloaded the 720p file, opened the editor with “Transcript ready”, and “never gonna give you up” built 5 clips of 26.6 s. |
| Server YouTube render | Rendered clip 1 from the server-loaded video (vertical, 26.6 s, 10 captions, Bebas Neue): 720×1280, 6,905,285 bytes, H.264 + AAC, 10 captions burned in; finished in about 81 s including first engine load. Full decode exit 0. Frames at 10 s and 20 s were viewed and showed clean captions (“NEVER GONNA GIVE YOU UP”, “NEVER GONNA SAY GOODBYE”). Evidence: `test-artifacts/server-yt-clip-01.mp4`. |
| Blocked link with server | In the browser, the TED talk link took 11.4 s: the server reported the sign-in block, relays also failed, and the app showed “YouTube blocked the server from fetching this video (sign-in check)… The free fallback relays could not load it either. Only use videos you have the right to clip.” No editor opened and the link stayed in the field. |
| Server-off fallback | With the API server stopped (the preview proxy returned 502 for `/api/health`), the link tab showed “No YouTube server is connected…” and `dQw4w9WgXcQ` still loaded through a free public relay in 4.3 s with “Transcript ready”. |
| Dockerfile lint | `hadolint 2.17.0` exits 0. First-pass warnings were fixed: the apt version-pin rule is ignored with a comment, `ffmpeg -version` is no longer piped, and `HEALTHCHECK` uses exec form. |
| Dockerfile content in node:22-bookworm-slim | The first run failed: the general `yt-dlp` asset is a Python zipapp, and the image has no `python3`. After switching to `yt-dlp_linux` (41.4 MB ELF), the retest passed in Debian 12 / Node 22.24.0 (`amd64`): apt installed ffmpeg 5.1.9, ca-certificates and curl; `yt-dlp --version` returned 2026.12.12; `npm ci` and `npm run build` passed; the server listened on port 10000; health and the Dockerfile healthcheck command returned exit 0; `/` served the app (836 bytes HTML); info took 2.5 s; media merge took 3.7 s (29,969,207 bytes, H.264 1280×720 + AAC, 213.09 s); Range returned 206 with 100 bytes; captions returned 4,263 bytes. This was not a real Docker-engine build. |
| Cookie plumbing | With a valid-format dummy `YT_COOKIES`, the server wrote `cache/cookies.txt` with mode 600 and yt-dlp read it: yt-dlp rewrote the file with YouTube visitor cookies (PREF, SOCS, YSC and others) next to `TEST_COOKIE`. With `YT_COOKIES_FILE`, yt-dlp added the same cookies to that file. Dummy cookies still got the sign-in check (`YOUTUBE_BLOCKED`). An invalid cookie file returns `BAD_COOKIES` (HTTP 500) with a clear message instead of claiming YouTube blocked the server. |
| Real YouTube cookies | `YT_COOKIES` held 24 `.youtube.com` cookies, including the login cookies (`SID`, `HSID`, `SSID`, `APISID`, `SAPISID`, `__Secure-1PSID`, `__Secure-3PSID` and others). The secret store had flattened the file to one line with spaces, so the server now rebuilds the cookie rows; the file is written with mode 600. Before the fix, yt-dlp saw no cookies and returned the sign-in check. After the fix, the TED link passed the sign-in check. On 27 December 2026 the same cookies stopped working: two rotating login cookies (`__Secure-1PSIDRTS`, `__Secure-3PSIDRTS`) expired at 21:25 UTC, and opening `/account` with them redirected to the Google sign-in page. After that, `zbQfkoSfspY`, TED, `T0sopYwP4Q8` and Gangnam Style all returned the sign-in check locally and on Render. |
| Cookie jar persistence | The server now keeps the cookie jar that `yt-dlp` refreshes while `YT_COOKIES` stays the same, and replaces it only when the secret changes (a SHA-256 of the seed is stored next to the jar). Tested with dummy cookies: the first call wrote `TEST_COOKIE`; a simulated rotation (`ROTATED_COOKIE`) remained after the second call; a restart with a different `YT_COOKIES` replaced the jar with `NEW_COOKIE`; both files had mode 600. In that test `dQw4w9WgXcQ` returned HTTP 200 even with dummy cookies, while `zbQfkoSfspY`, `T0sopYwP4Q8`, TED and Gangnam Style got the sign-in check with no cookies, expired cookies or a dummy cookie. |
| YouTube address block (27 Dec 2026) | For `zbQfkoSfspY` ("The Video Ends When Speed & Kai Win In Fortnite!", Live Speedy), YouTube returned “Sign in to confirm you’re not a bot” on Render (HTTP 502 `YOUTUBE_BLOCKED` in 9.4 s) and locally. yt-dlp without cookies and with `player_client` set to `tv`, `ios`, `android`, `mweb`, `web_safari`, `web_embedded` and `tv_simply` all failed the same way for `zbQfkoSfspY` and `T0sopYwP4Q8`. All 11 tested public Piped mirrors failed, and 12 public Invidious instances returned 403, 502 or were unreachable. The video itself is public: YouTube oEmbed returned its title and author. YouTube’s bot check is on the server’s network address; the server does not bypass it. With fresh cookies saved in `YT_COOKIES`, the server can use them; otherwise use **Upload a file**. |
| Blocked link fixed with fresh cookies (27 Dec 2026) | A refreshed `YT_COOKIES` (24 rows, none expired; the YouTube account page stayed on `www.youtube.com`) was saved and copied to the Render service env var with `PUT /v1/services/srv-dcooneqvcj2c7396mijg/env-vars`; a GET then showed the same hash. Locally, yt-dlp loaded `zbQfkoSfspY` and `T0sopYwP4Q8` with English captions. After deploy `dep-dcoq0v5ckfvc739hbch0`, `/api/youtube/info?v=zbQfkoSfspY` returned HTTP 200 in 59.9 s: the title, 2313 s, 854×480, 330.7 MB, `audioLanguage: en-US`, and captions `en` and `en-orig` (both auto-generated). The `en` track returned HTTP 502 `CAPTION_FAILED`; `en-orig` returned HTTP 200, 204,856 bytes of WebVTT. The first media fetch failed after about 7 minutes because the 5-minute cleanup timer removed the `.part` file (see the cache cleanup note above). After the cleanup fix (commit `f3f910b`, workflow run `52189987806`, deploy `dep-dcoq5qmk1f9s73cildhg` live), the log showed `yt-dlp -f 135+140-15 -> 480p (merge, audio en-US)` and `ready: 316.5 MB at 480p`; the Range request returned HTTP 206 for bytes 0-1023/331823754 in 107.9 s, and a cached repeat returned 206 in 0.36 s. In the live browser, the link opened the editor in 9 s, downloaded 316.5 MB, showed “Transcript: English (Orig) (auto-generated) · 719 lines”, and made 0 relay requests. A clip was not rendered in this test. |
| Node runtime for yt-dlp | With cookies, yt-dlp's signature solving failed until a JavaScript runtime was enabled (`WARNING: ... Signature solving failed`). The server now passes `--js-runtimes node:<current Node binary>`. After that, TED and `dQw4w9WgXcQ` returned real formats. |
| TED link with cookies | `/api/youtube/info?v=iG9CE55wbtY` returned HTTP 200 in 5.5–9.0 s: “Do schools kill creativity? | Sir Ken Robinson | TED”, 1203 s, 4 caption tracks (manual English first). The English manual WebVTT was 30,848 bytes; first cue at 0:27.1, “Good morning. How are you?”. |
| H.264-only stream selection | The first TED stream selected AV1 (960×720, format `398-sr+140-drc`, 94.7 MB), which loaded in the browser but failed to render because ffmpeg.wasm cannot decode AV1 (“Your platform doesn't suppport hardware accelerated AV1 decoding”). After limiting selection to H.264 MP4, TED picked `134+140-drc` at 320×240 (28.1 MB) and merged in 15.7 s. ffprobe: H.264 320×240 30 fps + AAC, 1203.47 s. `dQw4w9WgXcQ` still picked 720p. The browser error message now names an unsupported video codec instead of claiming out-of-memory. |
| TED browser load and clips | Pasting the TED link in the app showed “The CaptionCut YouTube server is connected”, loaded the editor with “Transcript ready” and the long-video warning, and “creativity and schools” built 11 clips of 29.4 s with 11–13 captions each. |
| TED browser render | Clip 1 (0:39–1:08, 29.4 s, 11 captions, Bebas Neue, vertical 720×1280) rendered in 68 s: 3,709,616 bytes, H.264 Main 720×1280 `yuv420p` + AAC-LC stereo, 29.37 s, full decode exit 0. Evidence: `test-artifacts/ted-clip-01.mp4` with frames at 10 s and 20 s. |
| Render API key check | The first key returned HTTP 401; the updated value was an 11-character placeholder with `…`. The final key was 32 characters, passed `/v1/users` and `/v1/owners`, and reached the workspace `My Workspace`. |
| Render deploy | Created Docker web service `srv-dcooneqvcj2c7396mijg` (`captioncut`, free plan, Oregon, health check `/api/health`, auto-deploy on) from <https://github.com/owenmtoth-netizen/captioncut>, with `YT_COOKIES` set as a service env var (3,592 characters). The first build failed at `npm ci` because `scripts/copy-ffmpeg-assets.mjs` was not in the image yet; after fixing the Dockerfile, the deploy reached `live` in about 38 s. A later deploy after raising the default timeouts (`feb535a`) also reached `live` in about 30 s. The service is at <https://captioncut.onrender.com>. |
| Render live checks | `/api/health` returned HTTP 200 with yt-dlp 2026.12.12, ffmpeg true, max height 720; `/` returned HTTP 200 (836 bytes HTML, production assets). Before raising timeouts, TED info returned 504 `TIMEOUT` at 48 s (old 45 s limit). After raising the default info/prepare timeouts to 150/600 s, TED info returned HTTP 200 in 47.9 s: title, 1203 s, 320×240, 4 caption tracks. Manual English WebVTT: 30,848 bytes in 0.43 s. `/api/youtube/media` returned HTTP 200 in 54.7 s: 29,415,391 bytes, H.264 320×240 30 fps + AAC, 1203.47 s. Range `bytes=0-99` returned 206 with 100 bytes. Cached repeats were immediate. |
| Render live browser | Opened <https://captioncut.onrender.com> in Chromium, pasted the TED link, and saw “The CaptionCut YouTube server is connected”; the editor opened with “Transcript ready” and the long-video warning. “creativity and schools” built 11 clips of 29.4 s with 11–12 captions each. Clip rendering itself still runs on the visitor's device; the TED render test above was done on the local preview. |
| Long YouTube link (`T0sopYwP4Q8`) | “iShowSpeed Returns To SOUTH KOREA!” (Live Speedy): 5,145 s (1:25:45), 640×360 at 360p (`134+140`), estimated 395,163,315 bytes; captions had English auto-generated first (2,052 transcript lines). The server merged it to 397,355,843 bytes (378.9 MB) on the first request. Browser load showed the long/large-video warning (“378.9 MB”, “1:25:45”), auto-split the video into 172 clips of 29.9 s, and gave the editor. Clip 1 rendered on the user's device in 106 s with a “Download MP4” button (the first test before the wait fix). |
| Cold-start video details wait | Root cause: the page stopped waiting for `/api/youtube/info` after 30 s, but the server's default info limit is 150 s and live cold reads took 48–65 s; the page then fell back to public relays. Fix: `INFO_REQUEST_TIMEOUT_MS = 240_000` in `src/lib/youtube.ts` (commit `5e79015`, built asset uses `24e4`). Tested on the fresh deploy: the page showed “Asking the CaptionCut YouTube server for this video…” for 65 s, then went straight to “Fetching the 360p video from the CaptionCut YouTube server…”. Only `captioncut.onrender.com` API requests were made; no public-relay requests. The server media fetch finished 55 s later; the browser downloaded 378.9 MB in about 8 s, read captions, and opened the editor with “Transcript ready”. Clip 1 rendered in 94 s with a “Download MP4” button. Deploy: workflow run `52183180973` (success), Render deploy `dep-dcop9u7lk1mc73flbce0` (`live`). |
| English-only captions | The server and page now accept only caption codes matching `/^en(?:[-_]|$)/i`, manual before auto-generated, with no non-English fallback. Live deploy `e115967`: `/api/youtube/info?v=T0sopYwP4Q8` returned only `en` (“English”, auto) and `en-orig` (“English (Orig)”, auto). Requests for `ab`, `aa` and `ko` returned HTTP 404 `NO_CAPTION`. The `en` auto track returned HTTP 502 from YouTube, so the page tried the next English track, `en-orig`, and showed “Transcript: English (Orig) (auto-generated) · 2329 lines”. Searching “korea” built 27 clips of 29.9 s with English captions (for example `We are here in South Korea.`). The TED video returned only `en` (manual), `en` (auto) and `en-orig` (auto). |
| English audio track | Root cause: many YouTube videos list several audio tracks (auto-dubs). Your video had 21 M4A tracks; all `140-*` tracks had equal bitrate, so the old sort picked `140-0` (Arabic in the current list; non-English), and the merged MP4 had non-English speech. `selectStream` now uses only English audio: explicit English first, preferring the original/default track and a non-DRC track; combined streams with non-English audio are skipped; untagged audio is allowed only when YouTube says the video language is English. If no English audio exists, the server returns HTTP 422 `NOT_ENGLISH` and the page does not try relays. Verified on live deploy `681ece0`: `/api/youtube/info?v=T0sopYwP4Q8` returned `audioLanguage: en-US`; the media log showed `yt-dlp -f 134+140-19 -> 360p (merge, audio en-US)` (YouTube metadata marks `140-19` as “English (US) original (default)”). The live browser loaded your video with `audioLanguage: en-US`, downloaded 378.9 MB in about 9 s, and opened the editor with “Transcript: English (auto-generated) · 2052 lines”. TED returned `audioLanguage: en`; locally Rick Astley returned `en`. The Korean-only Gangnam Style video returned HTTP 422 `NOT_ENGLISH` on the live server (a later retry hit YouTube's sign-in check before the language check). With a mocked `NOT_ENGLISH` response, the live page showed the English-audio message and made 0 relay requests. Uploaded files and typed scripts are not language-checked. |
| Push-to-deploy | Root cause: the service was created by API from a public Git URL (`https://github.com/owenmtoth-netizen/captioncut`), and Render auto-deploys only work with a connected Git provider (Render's GitHub App). GitHub had no Render webhook, and all deploys showed trigger `manual` or `api`. Fix: added `.github/workflows/deploy-render.yml` and the GitHub Actions secret `RENDER_API_KEY`; each push to `main` calls `POST /v1/services/srv-dcooneqvcj2c7396mijg/deploys` for the pushed commit. Tested: pushing `8cb6728` started Actions run `52181024566` (success in about 17 s), which started Render deploy `dep-dcop16avcj2c7397mlu0`; Render built and set that commit `live` in about 43 s with no manual step. |
| Transcript search | On the YouTube video, “never gonna give you up” built 5 non-overlapping clips of 26.6 s (default target 30 s), each around a matching line, with captions from the transcript (for example 10 captions on clip 1) and a visible reason like `Around 0:43 · matched "never", "gonna", "give", "up"`. A nonsense answer (“zzzz notinvideo”) showed an error and kept the existing clips; the confirmation dialog was accepted when clips already had captions. |
| Transcript cleanup | Music-note and bracket cues were removed: caption texts contained no `♪`/`[]` characters, and a freshly rendered clip showed clean burned-in lyrics with no missing-glyph boxes. |
| YouTube render | Clip 1 of the YouTube project (640×360, 26.6 s, 10 captions, Bebas Neue, original ratio) was downloaded as `new-yt-clean-clip-01.mp4` (2,121,876 bytes), decoded fully (exit 0), and frames at 3 s, 9 s and 15 s were viewed: captions burned in correctly. |
| Clip count bounds | 76 s video: allowed 3–5, with 20 and 30 disabled and a hint explaining the 5:00/7:30 minimums. 213 s YouTube video: allowed 7–14, with 3/5/20/30 disabled and 10 enabled. 620 s video: allowed 18–41, with 3/5/10 disabled (titles explain why) and 20/30 enabled. |
| 20 and 30 clip split | 620 s video: preset 20 → 20 clips of 31.0 s (Clip 1 `0:00–0:31`, clip 20 `9:49–10:20`); preset 30 → 30 clips of 20.7 s (Clip 1 `0:00–0:20`, clip 30 `9:59–10:20`); switching back to 20 split into 20 clips again. Every clip displayed a length inside 15–35 s. |
| Clip from here | At 0:08 of clip 1 in the 620 s project, **Clip from here** added Clip 21 of 30.0 s (`0:05–0:35`) with reason `Marked at 0:08 in the preview`, selected it, and the render results were cleared with the “render again” notice. |
| 20-clip library and ZIP | At 1280 px, all 20 rendered cards sat in one 4-column grid (`Download MP4`, `Share`, `Render again` per card) with a “many clips” warning before rendering. **Download all 20 clips (.zip)** produced `test-artifacts/new-20clips.zip` (20,426,883 bytes) in about 0.78 s: 20 MP4s plus `clips.txt`. The ZIP passed `unzip -t`; the 20 MP4s all decoded with exit 0; sampled clips were 320×180, H.264 + AAC, 31.0 s. |
| 5-clip YouTube ZIP | Rendered 5 clips from the YouTube project and downloaded `rick-astley-never-gonna-give-you-up-offi-clips.zip` (8.5 MB) with 5 MP4s plus `clips.txt`; all 5 decoded and an extracted frame showed burned-in lyrics (before the music-symbol cleanup, which was then fixed and rechecked). A single rendered card also downloaded normally. |
| Partial ZIP state | After rendering only 1 of 5 clips, the library button read “Download 1 of 5 rendered clips (.zip)” and a hint said to render all clips to include every clip; the ZIP button was disabled while nothing was rendered and while rendering. |
| Trim limits | Clip 1 trimmed to 16.0 s, then 15.5 s; forcing start further was clamped at 15.0 s. Start/End slider min/max updated to keep 15–35 s. |
| Captions | Script with `It's 9:30 — 50% done & ready! "Keep going," she said.` split into 6 timed captions. A manual caption was added, overlap warning appeared when it overlapped and cleared after moving it. Live preview showed captions at 0 s and 13 s. |
| Fonts | All 8 font cards rendered in their own families and all bundled fonts reported loaded by `document.fonts`. |
| Full-frame blurred fill (29 Dec 2026) | Production build served on the chat preview port in headless Chromium. Uploaded `test-assets/test-video.mp4` (640×360 landscape), typed a script, split captions. Step 3 showed badge “9:16 fill preview” and two video layers (blur backdrop + contain foreground). Step 4 had three shape buttons; the active default was `aspect-vertical-fill`, with note “Vertical 9:16 · 1080×1920 · full frame with blurred fill”. Rendering clip 1 (25.3 s) took about 120 s. ffprobe on the downloaded MP4 (`test-artifacts/new-fill-clip-01.mp4`, 8,256,714 bytes): H.264 High 1080×1920 30 fps `yuv420p`, AAC-LC 48 kHz stereo 189.5 kbps, 25.33 s, integrated loudness −14.0 LUFS. Frame at 8 s (`test-artifacts/new-fill-frame-b.png`) shows the full landscape picture sharp at 1080×608 in the middle, blurred fill top and bottom, and the caption “WATCH HOW EACH” with “EACH” in yellow. The center-crop option rendered earlier on the same build class (95 s, 5.96 MB). |
| 1080p server source fetch (29 Dec 2026) | Local server (`node server/index.mjs`, `YT_MAX_HEIGHT` unset) logged “max height 1080p”; `/api/health` returned `maxHeight: 1080`; `/api/youtube/info?v=dQw4w9WgXcQ` returned `width: 1920, height: 1080, sizeBytes: 84361446` (was 720p before). The media download and a browser render from a 1080p source were not tested in this check, and the live Render server is suspended (monthly quota), so the new default is not live yet. |
| Short-video format and quality (29 Dec 2026) | Production build served on the chat preview port in headless Chromium. Uploaded `test-assets/test-video.mp4` (76 s), typed a script, split captions, opened Step 3: the word-highlight switch was on, the preview showed “THIS IS THE” with “THIS” in yellow, badge “9:16 preview”, size 56 px. Step 4 showed “1080×1920 · smart center crop”. Rendering clip 1 (25.3 s) took 95 s. ffprobe on the downloaded MP4 (`test-artifacts/new-1080-clip-01.mp4`, 5,959,219 bytes): H.264 High 1080×1920 30 fps `yuv420p`, AAC-LC 48 kHz stereo 189.5 kbps, 25.33 s, integrated loudness −14.0 LUFS. Frames at 1.2 s and 8 s (`test-artifacts/new-1080-frame-a.png` and `new-1080-frame-b.png`) showed 3-word captions at 72% height with the spoken word (“THE”, “EACH”) in yellow with a black outline. Not checked: on a live phone, in Safari or Firefox, or a live YouTube clip with the new settings. |
| Vertical render | Clip 1 (25.3 s, 8 captions, Bebas Neue, uppercase, white with black outline) rendered as **720×1280, 25.33 s, 2,732,565 bytes**. |
| Original-ratio render | Trimmed 15.0 s clip (6 captions, Anton, mixed case, yellow text, black outline, navy 90% box, middle position, from source 1.0 s) rendered as **640×360, 15.0 s, 1,182,576 bytes** in **12.5 s including engine download**. |
| Silent-source render | 16.0 s video with no audio track and 3 captions (Poppins ExtraBold) rendered as **480×270, 16.0 s, 649,829 bytes** in **10.7 s including engine download**. The result has AAC-LC 48 kHz stereo audio with mean/max volume −91 dB (silence). |
| ffprobe checks | All three downloaded files: MP4, H.264 Main, `yuv420p`, AAC-LC 48 kHz stereo, 30 fps; `moov` atom before `mdat` (fast-start). |
| Frame checks | Frames extracted from the downloaded files and viewed: captions are burned in at the expected times and positions, with the correct font, colours, outline and box. Wrapped lines, colons, percent signs, apostrophes, quotes, ampersands and em dashes all showed correctly. |
| Full decode | `ffmpeg -v error -xerror -i <file> -map 0:v:0 -map 0:a:0 -f null -` exited 0 for all three downloaded files. |
| Multi-clip render | "Render all" produced clips 1–3 (25.3 s each); clips without captions rendered cleanly without text. |
| Cancel | Cancelling a re-render removed the progress panel, kept the earlier rendered result, and let the page continue normally. |
| Share | With a stubbed Web Share API, the app passed a `video/mp4` File with the right name and byte size. With file sharing reported as unavailable, the app showed the "Download the MP4" fallback message. |
| Result invalidation | Changing the shape after rendering cleared the old download links and showed the "render again" notice. |
| Large-video warning | A 190 s test video showed 7 clips of about 27.1 s and the memory warning on the upload step and again in the editor. |
| Responsive layout | Checked screenshots at 500 px (editor, style, export, landing) and 1280 px (landing, editor, style, export). No horizontal overflow at 1280 px. |
| Best-moments ranking (real transcript, Node) | Read the 204,856-byte `zbQfkoSfspY` WebVTT through `parseVtt`: 718 cleaned transcript cues, 13 sound/reaction tags, 0 `>>` marks left. `buildBestMomentClips` for the 2313 s video returned 30 non-overlapping clips in about 50 ms: lengths 25.831–32.630 s, all inside 15–35 s, all inside the video, all with captions. Clip 1: 37:54.88–38:24.47, 29.59 s, opening “Oh my god. I had 10 kills, bro.” and ending “Bro versus bro gauntlet.”; reason `Top moment 1 of 30 · hook at 37:54: “Oh my god. I had 10 kills, bro.” · question, reaction, direct address`. |
| Best-moments edge cases | Synthetic checks on the same transcript: 15 s video → 1 clip; 20 s → 1; 30 s → 2; 60 s → 4; 450 s → 30 clips of 15.0 s; 470 s → 30; 620 s → 30 (15.03–29.83 s, caption-aligned); 1200 s → 30; empty transcript → “This video has no English transcript lines to rank.”; 10 s video → “This video is too short to make a 15-second clip.”; flat “okay then” transcript → 30 clips. Every case had no overlaps and stayed inside the video. |
| Best-moments fallback (Node, edge cases) | Flat “okay then” captions (300 s → 17 clips; 47 s → 2), one-word “okay” captions (120 s → 6), captions only in the first 8 s of a 60 s video (1 clip, 15 s), a 20 s video with 8 s of captions (1 clip, 20 s), a 15 s video (1 clip), one 60 s caption cue (4 clips of 15 s), and unpunctuated random speech (240 s → 12 clips). Every case returned clips with no error, no overlaps, lengths inside 15–34.5 s and inside the video. The real `vdBPLJK_OeQ` transcript still gave 14 clips of 18.2–33.2 s. |
| Best-moments sentence cuts (real transcript, `vdBPLJK_OeQ`) | Fetched the 144,487-byte `en-orig` WebVTT through the local helper server with the fresh `YTCOOKIES1` cookies and read it through `parseVtt`: 430 cues, 0 cues with end punctuation, 3 sound tags, 1 pause over 0.4 s. `buildBestMomentClips` for the 1159 s video returned 14 non-overlapping clips in about 21 ms: lengths 18.23–33.19 s, 14 different lengths, all inside 15–34.5 s, all with captions. Checked every clip edge: ends and starts sat on clause or pause boundaries, for example end “…made sure to vent again okay” before “yes sir can I put my hands…”, end “…heard this” before a 2.77 s pause, end “…I play video games” before “yeah time goes…”. |
| Best-moments sentence cuts (Node, synthetic transcripts) | `buildBestMomentClips` checked on generated auto-caption style transcripts (punctuation, pauses, strong lines mixed with filler): 1159 s → 22 clips, 2313 s → 30 clips, 470 s → 11 clips; lengths varied from 15.08 s to 34.49 s, all inside 15–34.5 s, no overlaps, every clip had captions. Starts and ends sat on sentence boundaries (terminal punctuation or a clear pause); clips on the 1159 s transcript had 0 cases with more than 9 s after the last strong sentence (the old ranker had several). With punctuation removed, 600 s → 4 clips on pause boundaries; with sparse punctuation, 900 s → 21 clips. Empty transcript → “This video has no English transcript lines to rank.”; 10 s video → “This video is too short to make a 15-second clip.” This check used synthetic transcripts, not a live YouTube transcript. |
| Best-moments UI (local mock) | Production build served on the local preview; a mocked server response supplied a 620 s video and the 718-line English transcript. At 1280 px and 500 px, Step 2 showed “Find the best 30 moments” with the range hint, and clicking it replaced the 21 even-split clips with 30 ranked clips (Clip 1 of 15.0 s, 7 captions, preview at 3:30–3:45), showed the green “Picked the best 30 moments, ranked strongest first…” message and a visible “Top moment 1 of 30…” reason. No horizontal overflow at either width. Screenshots: `test-artifacts/best-moments-after.png` and `test-artifacts/best-moments-500.png`. |
| Best-moments live (Render, 38:33 video) | Deploy `dep-dcor2jmk1f9s73cln510` (commit `43fd798`, workflow run `52197280360`) went live. On <https://captioncut.onrender.com/?best=1>, the `zbQfkoSfspY` link opened the editor with “Transcript: English (Orig) (auto-generated) · 718 lines” and the initial even split of 78 clips of 29.7 s. The cold media fetch after the redeploy took about 2.5 minutes; the server was not blocked. Clicking **Find the best 30 moments** replaced the 78 clips with 30 ranked clips in about 1.8 s including the DOM update. Live check of all 30 cards: 30 clips, lengths 25.8–32.6 s, none outside 15–35 s, no overlaps, titles `Top moment 1 of 30` through `Top moment 30 of 30`. Clip 1 (37:54–38:24, 29.6 s, 17 captions) showed the preview caption “OH MY GOD. I HAD 10 KILLS, BRO.” and reason `Top moment 1 of 30 · hook at 37:54: “Oh my god. I had 10 kills, bro.” · question, reaction, direct address`; selecting Clip 2 switched the preview to 18:00–18:30, 30.8 s, with its own caption and reason. The green message read “Picked the best 30 moments, ranked strongest first. Each clip is 25.8 s–32.6 s long, so every clip stays under 35 seconds…”. No horizontal overflow at 1280 px. Screenshot: `test-artifacts/live-best-moments-editor.png`. The new best-moments clips were not rendered to MP4 in this live check. |

Downloaded files and screenshots kept for reference:

- `test-artifacts/downloaded-clip-01-vertical.mp4`
- `test-artifacts/downloaded-clip-01-original-anton.mp4`
- `test-artifacts/downloaded-clip-no-audio-poppins.mp4`
- `test-artifacts/new-youtube-clips.zip` — 5-clip YouTube ZIP (before the music-symbol cleanup)
- `test-artifacts/new-yt-clean-clip-01.mp4` and `new-yt-clean-frame-*.png` — clean YouTube caption render
- `test-artifacts/new-20clips.zip` — 20-clip ZIP from the 620 s test video
- `test-artifacts/server-yt-clip-01.mp4` (with `server-yt-clip-frame-10.png` and `server-yt-clip-frame-20.png`) — vertical clip rendered from the 720p server download, with clean burned-in captions
- `test-artifacts/ted-clip-01.mp4` (with `ted-clip-frame-10.png` and `ted-clip-frame-20.png`) — vertical clip rendered from the TED link using real cookies
- `test-artifacts/server-youtube-editor-500.png`, `server-youtube-moments-500.png`, `server-youtube-render-done-500.png`, `server-youtube-blocked-500.png` — server-mode browser screenshots
- `test-artifacts/best-moments-after.png`, `best-moments-500.png`, `best-moments-before.png`, `live-best-moments-editor.png` — best-moments editor checks
- `test-artifacts/new-20clips-library-1280.png`, `new-editor-moments-clean.png`, `new-landing-desktop.png` and other `new-*` screenshots
- Extracted frames are in `test-artifacts/frames/` and `test-artifacts/new-yt-*`.

**Not tested:** a local Docker-engine build (the Dockerfile ran in a user-space `node:22-bookworm-slim` container and in Render's real Docker build); rendering and zipping all 30 clips from a 30-clip split (the 30-clip split itself was verified); rendering a new best-moments clip to MP4 (its editor preview and captions were checked live, and the unchanged render engine was verified on other clips); a YouTube video with only auto-generated captions; uploaded files or typed scripts in another language (they are not language-checked); physical phones, Safari, Firefox, a real OS share sheet, or uploading the output to TikTok/Instagram/YouTube. YouTube checks and relays can change at any time. The real-cookie test used one TED link; cookies expire, and other videos or a different server IP may still get a sign-in check. Render's free plan sleeps after inactivity, so the first visit after a pause is slower.

---

## Project structure

```text
.
├── index.html
├── package.json
├── vite.config.ts
├── tsconfig.json
├── Dockerfile                           # app + YouTube server (Node 22, ffmpeg, yt-dlp)
├── .dockerignore
├── netlify.toml
├── .github/workflows/deploy-render.yml  # deploy on push to main via the Render API
├── .github/workflows/deploy-pages.yml   # optional GitHub Pages deploy
├── server/
│   ├── index.mjs                        # static app + /api/youtube/* (yt-dlp, ffmpeg merge, cache)
│   ├── install-yt-dlp.sh                # downloads server/bin/yt-dlp (Linux/macOS)
│   └── bin/yt-dlp                       # generated, git-ignored
├── public/
│   ├── favicon.svg
│   ├── .nojekyll
│   ├── fonts/                           # 8 caption TTFs + 4 Poppins UI weights + licenses
│   │   ├── SOURCES.md
│   │   └── licenses/
│   └── vendor/ffmpeg/                   # generated by scripts/copy-ffmpeg-assets.mjs
├── scripts/
│   ├── copy-ffmpeg-assets.mjs           # copies worker + single-thread core locally
│   └── make-test-video.sh               # builds the 76 s ffmpeg test video
├── src/
│   ├── main.tsx                         # mounts React and injects @font-face rules
│   ├── App.tsx                          # state, step flow, render orchestration
│   ├── types.ts
│   ├── styles.css
│   ├── data/fonts.ts                    # bundled font definitions
│   ├── lib/
│   │   ├── captions.ts                  # script split, timing, overlaps, style defaults
│   │   ├── clips.ts                     # length/count split plans, bounds, trim limits, output sizes
│   │   ├── highlights.ts                # best-moments ranker and keyword search over transcripts → clips
│   │   ├── youtube.ts                   # YouTube link parsing, server + relay loading, VTT transcript parsing
│   │   ├── engine.ts                    # ffmpeg.wasm worker lifecycle and error messages
│   │   ├── renderPlan.ts                # crop/scale, text wrapping, drawbox/drawtext graph
│   │   ├── format.ts                    # time/size helpers
│   │   └── video.ts                     # upload limits and large-video warning
│   └── components/
│       ├── UploadStep.tsx
│       ├── EditorStep.tsx
│       ├── Preview.tsx
│       ├── StyleStep.tsx
│       ├── ExportStep.tsx
│       ├── PostGuide.tsx
│       ├── Stepper.tsx
│       └── Icon.tsx
├── test-assets/
│   ├── test-video.mp4                   # 76 s sample/test video
│   └── test-video-long.mp4              # 620 s test video for 20/30 clip checks
└── test-artifacts/                      # local verification downloads, ZIPs and screenshots (git-ignored)
```

### How rendering works

1. `VideoEngine.ensureLoaded()` downloads `public/vendor/ffmpeg/` files from the site itself and starts one ffmpeg.wasm worker. The core is `@ffmpeg/core` 0.12.10 (single-thread), so no `SharedArrayBuffer` or COOP/COEP headers are needed.
2. The source video is copied into the worker's file system once. A quick probe with `ffmpeg -i input` checks for an audio stream.
3. For each clip, `buildRenderPlan()` builds a filter graph:
   - crop (for 9:16) and scale to the output size, 30 fps, `yuv420p`;
   - optional `drawbox` for the caption background;
   - one `drawtext` filter per wrapped caption line, using `fontfile=font.ttf`, `textfile=cc_N.txt`, `expansion=none`, and `enable='between(t,start,end)'`.
4. The bundled font TTF and caption text files are written into the worker just before encoding, so there is no escaping trouble with quotes, colons, percent signs or commas.
5. ffmpeg encodes with `libx264` (Main, CRF 23, `veryfast`) and native `aac` (128 kbps, 48 kHz, stereo), with `-movflags +faststart`, then the MP4 is read back as a Blob and exposed through a Blob URL for preview, download and Share.

The single worker stays loaded between renders. Editing clips, captions, style or shape revokes old result URLs and requires a re-render.

### Updating ffmpeg.wasm

Versions are pinned in `package.json` (`@ffmpeg/ffmpeg` and `@ffmpeg/core` both 0.12.10). If you bump them, make sure `scripts/copy-ffmpeg-assets.mjs` still points to the files in the new package layout, run `npm install`, and test a render. `public/vendor/ffmpeg/` is generated and git-ignored.

---

## Fonts and licenses

All fonts are from the [Google Fonts repository](https://github.com/google/fonts) and are licensed under the SIL Open Font License 1.1. License texts are stored with the fonts in `public/fonts/licenses/`, and `public/fonts/SOURCES.md` lists each file and its source path.

- Caption fonts: Bebas Neue, Anton, Poppins ExtraBold, Archivo Black, Bangers, Lobster, Playfair Display (variable file at Regular weight), Courier Prime Bold.
- Interface fonts: Poppins Regular, Medium and SemiBold.

The app itself uses React (MIT), Vite (MIT), `fflate` (MIT), `@ffmpeg/ffmpeg` (MIT) and `@ffmpeg/core` (GPL build of FFmpeg with libx264; see the package licenses for details). The optional server uses `yt-dlp` (Unlicense) and a separately installed `ffmpeg`; neither binary is committed to this repository. No remote font service, analytics or third-party API is called by the app. Network requests go to YouTube through the connected CaptionCut server (or through the optional free Piped relays) only when you paste a YouTube link.
