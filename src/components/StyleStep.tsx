import type { CaptionFont, CaptionPosition, CaptionStyle, Clip, OutputSpec, VideoMeta } from "../types";
import { CAPTION_FONTS, getCaptionFont } from "../data/fonts";
import { BACKGROUND_COLORS, HIGHLIGHT_COLORS, OUTLINE_COLORS, TEXT_COLORS } from "../lib/captions";
import { Icon } from "./Icon";
import { Preview } from "./Preview";

type StyleStepProps = {
  video: VideoMeta;
  clip: Clip;
  clipIndex: number;
  style: CaptionStyle;
  output: OutputSpec;
  onChange: (patch: Partial<CaptionStyle>) => void;
  onBack: () => void;
  onContinue: () => void;
};

type SwitchProps = {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  testId?: string;
};

function Switch({ checked, onChange, label, testId }: SwitchProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`switch${checked ? " is-on" : ""}`}
      onClick={() => onChange(!checked)}
      data-testid={testId}
    >
      <span className="switch-knob" />
    </button>
  );
}

const POSITIONS: Array<{ value: CaptionPosition; label: string }> = [
  { value: "bottom", label: "Bottom" },
  { value: "middle", label: "Middle" },
  { value: "top", label: "Top" },
];

export function StyleStep({ video, clip, clipIndex, style, output, onChange, onBack, onContinue }: StyleStepProps) {
  const font: CaptionFont = getCaptionFont(style.fontId);
  const backgroundOpacity = Math.round(style.backgroundOpacity * 100);

  return (
    <div className="style-page">
      <div className="workspace-grid">
        <aside className="preview-col">
          <div className="preview-card card">
            <div className="preview-head">
              <div>
                <p className="eyebrow">Style preview · Clip {clipIndex + 1}</p>
                <h2>{font.name}</h2>
              </div>
              <span className="duration-badge">{style.size} px</span>
            </div>
            <Preview video={video} clip={clip} style={style} font={font} output={output} />
            <p className="preview-footnote">
              <Icon name="info" size={15} />
              Captions are burned into the pixels of the downloaded video, so every app shows them.
            </p>
          </div>
        </aside>

        <div className="style-col">
          <section className="card panel" aria-labelledby="font-heading">
            <div className="panel-head">
              <div>
                <p className="eyebrow">Step 3 · Font</p>
                <h2 id="font-heading">Pick the font for your captions</h2>
              </div>
            </div>
            <p className="panel-lead">
              All 8 fonts are bundled with this site. The preview and the rendered MP4 use the exact same font file, so
              you can choose a look even when you are offline.
            </p>
            <div className="font-grid" role="radiogroup" aria-label="Caption font">
              {CAPTION_FONTS.map((item) => {
                const selected = item.id === style.fontId;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    className={`font-card${selected ? " is-selected" : ""}`}
                    onClick={() => onChange({ fontId: item.id })}
                    data-testid={`font-option-${item.id}`}
                  >
                    <span
                      className="font-sample"
                      style={{ fontFamily: `"${item.family}", sans-serif`, fontWeight: item.cssWeight }}
                      aria-hidden="true"
                    >
                      {item.sample}
                    </span>
                    <span className="font-meta">
                      <strong>{item.name}</strong>
                      <span>{item.tagline}</span>
                    </span>
                    {selected && (
                      <span className="font-check" aria-hidden="true">
                        <Icon name="check" size={15} />
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          </section>

          <section className="card panel" aria-labelledby="highlight-heading">
            <div className="panel-head">
              <div>
                <p className="eyebrow">Short-video caption style</p>
                <h2 id="highlight-heading">Short word groups with a spoken-word highlight</h2>
              </div>
              <Switch
                checked={style.wordByWord}
                onChange={(wordByWord) => onChange({ wordByWord })}
                label="Word-by-word captions"
                testId="style-word-highlight"
              />
            </div>
            <p className="panel-lead">
              This is the caption look most Shorts, Reels and TikToks use: up to 3 words on screen at a time, with the
              word being spoken in a second colour. Turn it off to show full caption lines instead.
            </p>
            {style.wordByWord ? (
              <div className="option-block">
                <span className="option-label">Spoken-word colour</span>
                <div className="swatch-row">
                  {HIGHLIGHT_COLORS.map((color) => (
                    <button
                      key={color}
                      type="button"
                      className={`swatch${style.highlightColor.toUpperCase() === color ? " is-selected" : ""}`}
                      style={{ backgroundColor: color }}
                      onClick={() => onChange({ highlightColor: color })}
                      aria-label={`Spoken-word colour ${color}`}
                      aria-pressed={style.highlightColor.toUpperCase() === color}
                      data-testid={`highlight-color-${color.replace("#", "")}`}
                    >
                      {style.highlightColor.toUpperCase() === color && <Icon name="check" size={15} />}
                    </button>
                  ))}
                  <label className="swatch-custom" title="Pick a custom spoken-word colour">
                    <input
                      type="color"
                      value={style.highlightColor}
                      onChange={(event) => onChange({ highlightColor: event.target.value.toUpperCase() })}
                      aria-label="Custom spoken-word colour"
                      data-testid="custom-highlight-color"
                    />
                    <span>Custom</span>
                  </label>
                </div>
              </div>
            ) : (
              <p className="hint">Word-by-word captions are off. Each caption line shows as one block.</p>
            )}
          </section>

          <section className="card panel" aria-labelledby="colour-heading">
            <div className="panel-head">
              <div>
                <p className="eyebrow">Text</p>
                <h2 id="colour-heading">Size, case and colour</h2>
              </div>
            </div>

            <div className="option-row">
              <div>
                <span className="option-label" id="uppercase-label">
                  UPPERCASE
                </span>
                <span className="option-help">Force every caption into capital letters.</span>
              </div>
              <Switch
                checked={style.uppercase}
                onChange={(uppercase) => onChange({ uppercase })}
                label="Uppercase captions"
                testId="style-uppercase"
              />
            </div>

            <div className="option-block">
              <div className="range-label-row">
                <label htmlFor="caption-size">Caption size</label>
                <strong data-testid="style-size-value">{style.size} px</strong>
              </div>
              <input
                id="caption-size"
                type="range"
                min={28}
                max={78}
                step={1}
                value={style.size}
                onChange={(event) => onChange({ size: Number(event.target.value) })}
                data-testid="style-size"
              />
              <div className="range-scale" aria-hidden="true">
                <span>Smaller</span>
                <span>Bigger</span>
              </div>
              <p className="hint">Sizes are relative to a 720 px wide output, so they scale correctly in both shapes.</p>
            </div>

            <div className="option-block">
              <span className="option-label">Text colour</span>
              <div className="swatch-row">
                {TEXT_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    className={`swatch${style.color.toUpperCase() === color ? " is-selected" : ""}`}
                    style={{ backgroundColor: color }}
                    onClick={() => onChange({ color })}
                    aria-label={`Text colour ${color}`}
                    aria-pressed={style.color.toUpperCase() === color}
                    data-testid={`text-color-${color.replace("#", "")}`}
                  >
                    {style.color.toUpperCase() === color && <Icon name="check" size={15} />}
                  </button>
                ))}
                <label className="swatch-custom" title="Pick a custom text colour">
                  <input
                    type="color"
                    value={style.color}
                    onChange={(event) => onChange({ color: event.target.value.toUpperCase() })}
                    aria-label="Custom text colour"
                    data-testid="custom-text-color"
                  />
                  <span>Custom</span>
                </label>
              </div>
            </div>
          </section>

          <section className="card panel" aria-labelledby="outline-heading">
            <div className="panel-head">
              <div>
                <p className="eyebrow">Outline</p>
                <h2 id="outline-heading">Keep text sharp over any video</h2>
              </div>
              <Switch
                checked={style.outline}
                onChange={(outline) => onChange({ outline })}
                label="Caption outline"
                testId="style-outline"
              />
            </div>

            {style.outline ? (
              <>
                <div className="option-block">
                  <div className="range-label-row">
                    <label htmlFor="outline-width">Outline thickness</label>
                    <strong>{style.outlineWidth} px</strong>
                  </div>
                  <input
                    id="outline-width"
                    type="range"
                    min={1}
                    max={9}
                    step={1}
                    value={style.outlineWidth}
                    onChange={(event) => onChange({ outlineWidth: Number(event.target.value) })}
                    data-testid="style-outline-width"
                  />
                </div>
                <div className="option-block">
                  <span className="option-label">Outline colour</span>
                  <div className="swatch-row">
                    {OUTLINE_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        className={`swatch${style.outlineColor.toUpperCase() === color ? " is-selected" : ""}`}
                        style={{ backgroundColor: color }}
                        onClick={() => onChange({ outlineColor: color })}
                        aria-label={`Outline colour ${color}`}
                        aria-pressed={style.outlineColor.toUpperCase() === color}
                        data-testid={`outline-color-${color.replace("#", "")}`}
                      >
                        {style.outlineColor.toUpperCase() === color && <Icon name="check" size={15} />}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <p className="hint">The outline is off. Turn it on for a border around each letter.</p>
            )}
          </section>

          <section className="card panel" aria-labelledby="background-heading">
            <div className="panel-head">
              <div>
                <p className="eyebrow">Background box</p>
                <h2 id="background-heading">Add a readable block behind the words</h2>
              </div>
              <Switch
                checked={style.background}
                onChange={(background) => onChange({ background })}
                label="Caption background box"
                testId="style-background"
              />
            </div>

            {style.background ? (
              <>
                <div className="option-block">
                  <div className="range-label-row">
                    <label htmlFor="background-opacity">Box opacity</label>
                    <strong>{backgroundOpacity}%</strong>
                  </div>
                  <input
                    id="background-opacity"
                    type="range"
                    min={20}
                    max={100}
                    step={2}
                    value={backgroundOpacity}
                    onChange={(event) => onChange({ backgroundOpacity: Number(event.target.value) / 100 })}
                    data-testid="style-background-opacity"
                  />
                </div>
                <div className="option-block">
                  <span className="option-label">Box colour</span>
                  <div className="swatch-row">
                    {BACKGROUND_COLORS.map((color) => (
                      <button
                        key={color}
                        type="button"
                        className={`swatch${style.backgroundColor.toUpperCase() === color ? " is-selected" : ""}`}
                        style={{ backgroundColor: color }}
                        onClick={() => onChange({ backgroundColor: color })}
                        aria-label={`Background colour ${color}`}
                        aria-pressed={style.backgroundColor.toUpperCase() === color}
                        data-testid={`bg-color-${color.replace("#", "")}`}
                      >
                        {style.backgroundColor.toUpperCase() === color && <Icon name="check" size={15} />}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            ) : (
              <p className="hint">The background is off. Turn it on for a solid box behind each caption.</p>
            )}
          </section>

          <section className="card panel" aria-labelledby="position-heading">
            <div className="panel-head">
              <div>
                <p className="eyebrow">Placement</p>
                <h2 id="position-heading">Where should captions sit?</h2>
              </div>
            </div>
            <div className="segmented" role="group" aria-label="Caption position">
              {POSITIONS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={style.position === item.value ? "is-active" : ""}
                  aria-pressed={style.position === item.value}
                  onClick={() => onChange({ position: item.value })}
                  data-testid={`position-${item.value}`}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <p className="hint">
              Bottom is best for most short videos. On vertical clips it sits at 72% of the height, above the app buttons and description.
            </p>
          </section>
        </div>
      </div>

      <div className="step-footer">
        <button type="button" className="btn ghost" onClick={onBack} data-testid="back-to-clips">
          <Icon name="arrowLeft" size={18} />
          Back to clips
        </button>
        <div className="step-footer-right">
          <span className="footer-hint">Next: render your MP4s and download them.</span>
          <button type="button" className="btn primary large" onClick={onContinue} data-testid="continue-to-render">
            Continue to render
            <Icon name="arrowRight" size={18} />
          </button>
        </div>
      </div>
    </div>
  );
}
