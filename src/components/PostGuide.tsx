import { Icon } from "./Icon";

type Platform = {
  name: string;
  tagline: string;
  steps: string[];
  desktop: string;
  link: string;
  linkLabel: string;
};

const PLATFORMS: Platform[] = [
  {
    name: "TikTok",
    tagline: "Best with the vertical 9:16 clip",
    steps: [
      "Download the clip with the Download MP4 button above.",
      "Open TikTok and tap the + button.",
      "Tap Upload, then choose the MP4 from your camera roll or files.",
      "Add a sound, cover and description, then tap Post.",
    ],
    desktop: "On a computer, open tiktok.com/upload, choose the MP4, add your details and click Post.",
    link: "https://www.tiktok.com/upload",
    linkLabel: "Open TikTok upload",
  },
  {
    name: "Instagram Reels",
    tagline: "Best with the vertical 9:16 clip",
    steps: [
      "Download the clip with the Download MP4 button above.",
      "Open Instagram and tap +, then choose Reel.",
      "Pick the MP4 from your gallery, then tap Next.",
      "Choose a cover, tap Next, add a caption and tap Share.",
    ],
    desktop: "On a computer, use Create on instagram.com, select the MP4, pick a cover and share it as a Reel.",
    link: "https://www.instagram.com/",
    linkLabel: "Open Instagram",
  },
  {
    name: "YouTube Shorts",
    tagline: "Vertical 9:16 or original both work",
    steps: [
      "Download the clip with the Download MP4 button above.",
      "Open YouTube and tap +, then choose Create a Short.",
      "Tap the gallery or upload icon, choose the MP4 and tap Next.",
      "Add a title and description (add #Shorts), then tap Upload Short.",
    ],
    desktop: "On a computer, go to studio.youtube.com, click Create, then Upload videos. Keep it vertical and add #Shorts in the title or description.",
    link: "https://studio.youtube.com/",
    linkLabel: "Open YouTube Studio",
  },
];

export function PostGuide() {
  return (
    <section className="post-guide" aria-labelledby="post-guide-heading">
      <div className="section-heading">
        <p className="eyebrow">Post it</p>
        <h2 id="post-guide-heading">How to post a clip on each platform</h2>
        <p className="section-lead">
          CaptionCut does not post to social platforms for you. Each platform needs its own account, and automatic
          posting needs a paid API. Use the Share button where your browser supports file sharing (many phones do), or
          download the MP4 and upload it in the app. Menu names can shift a little when apps update.
        </p>
      </div>

      <div className="platform-grid">
        {PLATFORMS.map((platform) => (
          <article key={platform.name} className="platform-card card">
            <h3>{platform.name}</h3>
            <p className="platform-tagline">{platform.tagline}</p>
            <ol className="platform-steps">
              {platform.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
            <p className="platform-desktop">{platform.desktop}</p>
            <a className="text-link" href={platform.link} target="_blank" rel="noopener noreferrer">
              {platform.linkLabel}
              <Icon name="arrowRight" size={15} />
            </a>
          </article>
        ))}
      </div>

      <p className="post-note">
        <Icon name="info" size={16} />
        The vertical 9:16 clip (1080×1920) is the safest shape for TikTok, Reels and Shorts. Word-by-word captions keep
        the clip easy to watch with the sound off. The first 1–3 seconds matter most, so start with the strongest
        moment. Short clips under 3 minutes work on all three apps. TikTok's Creator Rewards program pays only for
        videos over 1 minute, which is longer than CaptionCut's 15–35 second clips.
      </p>
    </section>
  );
}
