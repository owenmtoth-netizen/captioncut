import type { Step } from "../types";
import { Icon } from "./Icon";

const STEPS: Array<{ step: Step; label: string; shortLabel: string; hint: string }> = [
  { step: 1, label: "Upload", shortLabel: "Upload", hint: "Pick a video" },
  { step: 2, label: "Clips & captions", shortLabel: "Clips", hint: "Trim and time" },
  { step: 3, label: "Style", shortLabel: "Style", hint: "Font and look" },
  { step: 4, label: "Render & share", shortLabel: "Render", hint: "Download or share" },
];

type StepperProps = {
  current: Step;
  onSelect: (step: Step) => void;
  disabled?: boolean;
};

export function Stepper({ current, onSelect, disabled = false }: StepperProps) {
  return (
    <nav className="stepper" aria-label="Progress">
      <ol className="stepper-list">
        {STEPS.map((item, index) => {
          const state = item.step < current ? "done" : item.step === current ? "current" : "upcoming";
          return (
            <li key={item.step} className={`stepper-item is-${state}`}>
              {index > 0 && <span className="stepper-line" aria-hidden="true" />}
              <button
                type="button"
                className="stepper-button"
                onClick={() => onSelect(item.step)}
                disabled={disabled || item.step === current}
                aria-current={item.step === current ? "step" : undefined}
                aria-label={`Step ${item.step}: ${item.label}`}
                data-testid={`step-${item.step}`}
              >
                <span className="stepper-num">{state === "done" ? <Icon name="check" size={16} /> : item.step}</span>
                <span className="stepper-copy">
                  <span className="stepper-label">
                    <span className="stepper-label-long">{item.label}</span>
                    <span className="stepper-label-short">{item.shortLabel}</span>
                  </span>
                  <span className="stepper-hint">{item.hint}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
