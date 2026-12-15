export interface OxygenationColorScale {
  range: number;
  left: string;
  right: string;
  neutral: string;
}

const BLUE = [29, 78, 216];
const INDIGO = [99, 102, 241];
const RED = [220, 38, 38];

function rgb(values: number[]): string {
  return `rgb(${values[0]},${values[1]},${values[2]})`;
}

export function mixRgb(a: number[], b: number[], amount: number): number[] {
  return a.map((value, index) => Math.round(value + (b[index] - value) * amount));
}

// Map session-relative HbO change to deep blue → indigo → saturated red.
export function oxygenationToColor(level: number, range: number): string {
  const normalized = Math.max(-1, Math.min(1, level / Math.max(0.001, range)));
  const shaped = normalized >= 0 ? Math.pow(normalized, 0.72) : -Math.pow(-normalized, 0.72);
  return rgb(shaped >= 0 ? mixRgb(INDIGO, RED, shaped) : mixRgb(INDIGO, BLUE, -shaped));
}

export function buildOxygenationColorScale(levels: number[], range: number): OxygenationColorScale {
  const safeRange = Math.max(0.0025, range);
  const left = oxygenationToColor(levels[0] ?? 0, safeRange);
  const right = oxygenationToColor(levels[1] ?? 0, safeRange);
  return { range: safeRange, left, right, neutral: rgb(INDIGO) };
}

// The tracker follows recent movement but decays slowly, so one transient spike does
// not permanently flatten the colors. The same range is shared by the logo and bars.
export class OxygenationColorTracker {
  private peak = 0.006;

  update(levels: number[]): number {
    const magnitude = Math.max(0, ...levels.map((level) => Math.abs(level)));
    this.peak = Math.max(magnitude, this.peak * 0.985);
    this.peak = Math.min(0.12, Math.max(0.0025, this.peak));
    return this.peak * 1.12;
  }

  reset(): void {
    this.peak = 0.006;
  }
}
