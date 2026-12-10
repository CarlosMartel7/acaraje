import { code, imp } from "ts-poet";

const useEffect = imp("useEffect@react");
const useRef = imp("useRef@react");
const useState = imp("useState@react");
const Input = imp("Input@@/components/ui/input");
const Button = imp("Button@@/components/ui/button");
const cn = imp("cn@@/lib/utils");
const normalizeHexColor = imp("normalizeHexColor@@/lib/crud/field-values");

// A mapped color field: an inline color panel (saturation area, hue slider, hex input and preset
// swatches) writing "#rrggbb". It needs no storage, so it works whatever storage's state. Empty
// means no color; the server stores it as null.
export const writeColorField = () => code`
const SWATCHES = ["#ef4444", "#f97316", "#eab308", "#22c55e", "#14b8a6", "#3b82f6", "#6366f1", "#ec4899"];

type Hsv = { h: number; s: number; v: number };

function hexToHsv(hex: string): Hsv {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
  }
  return { h: (h * 60 + 360) % 360, s: max === 0 ? 0 : d / max, v: max };
}

function hsvToHex({ h, s, v }: Hsv): string {
  const f = (k: number) => {
    const n = (k + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(n, 4 - n, 1));
  };
  const hex = (x: number) => Math.round(x * 255).toString(16).padStart(2, "0");
  return \`#\${hex(f(5))}\${hex(f(3))}\${hex(f(1))}\`;
}

export interface ColorFieldProps {
  label: string;
  required?: boolean;
  /** "#rrggbb", or "" for no color. */
  value: string;
  onChange: (value: string) => void;
  error?: string | null;
}

export function ColorField({ label, required, value, onChange, error }: ColorFieldProps) {
  const color = ${normalizeHexColor}(value ?? "");
  const [hsv, setHsv] = ${useState}<Hsv>(() => hexToHsv(color ?? "#6366f1"));
  const [text, setText] = ${useState}(value ?? "");
  const area = ${useRef}<HTMLDivElement>(null);

  // Follows changes from outside (a swatch, the hex input, a reset), keeping the hue of greys.
  ${useEffect}(() => {
    setText(value ?? "");
    if (color && hsvToHex(hsv) !== color) {
      const next = hexToHsv(color);
      setHsv(next.s === 0 ? { ...next, h: hsv.h } : next);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  const commit = (next: Hsv) => {
    setHsv(next);
    onChange(hsvToHex(next));
  };

  const pick = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = area.current?.getBoundingClientRect();
    if (!rect) return;
    const s = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
    const v = 1 - Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
    commit({ ...hsv, s, v });
  };

  const nudge = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 0.1 : 0.02;
    const moves: Record<string, Partial<Hsv>> = {
      ArrowLeft: { s: Math.max(0, hsv.s - step) },
      ArrowRight: { s: Math.min(1, hsv.s + step) },
      ArrowUp: { v: Math.min(1, hsv.v + step) },
      ArrowDown: { v: Math.max(0, hsv.v - step) },
    };
    if (!moves[event.key]) return;
    event.preventDefault();
    commit({ ...hsv, ...moves[event.key] });
  };

  return (
    <div className="space-y-2">
      <label className="block text-xs font-mono text-muted-foreground">
        {label}
        {required && <span className="text-rose-custom ml-1">*</span>}
      </label>
      <div className="rounded border border-border/50 p-3 space-y-3 max-w-96">
        <div
          ref={area}
          role="slider"
          tabIndex={0}
          aria-label={\`\${label}: saturation and brightness\`}
          aria-valuetext={color ?? "no color"}
          onPointerDown={(event) => {
            event.currentTarget.setPointerCapture(event.pointerId);
            pick(event);
          }}
          onPointerMove={(event) => {
            if (event.currentTarget.hasPointerCapture(event.pointerId)) pick(event);
          }}
          onKeyDown={nudge}
          className="relative h-32 rounded cursor-crosshair touch-none"
          style={{ backgroundColor: \`hsl(\${hsv.h} 100% 50%)\`, backgroundImage: "linear-gradient(to top, #000, transparent), linear-gradient(to right, #fff, transparent)" }}
        >
          <span
            className="absolute w-3 h-3 -ml-1.5 -mt-1.5 rounded-full border-2 border-white shadow pointer-events-none"
            style={{ left: \`\${hsv.s * 100}%\`, top: \`\${(1 - hsv.v) * 100}%\` }}
          />
        </div>
        <input
          type="range"
          min={0}
          max={359}
          value={Math.round(hsv.h)}
          onChange={(event) => commit({ ...hsv, h: Number(event.target.value) })}
          aria-label={\`\${label}: hue\`}
          className="w-full h-2 appearance-none rounded cursor-pointer"
          style={{ background: "linear-gradient(to right, #f00, #ff0, #0f0, #0ff, #00f, #f0f, #f00)" }}
        />
        <div className="flex items-center gap-2">
          <span className="w-8 h-8 rounded border border-border/50 shrink-0" style={{ background: color ?? "transparent" }} aria-hidden />
          <${Input}
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              const next = ${normalizeHexColor}(event.target.value);
              if (next || event.target.value.trim() === "") onChange(next ?? "");
            }}
            placeholder="#rrggbb"
            className="font-mono h-8 text-xs"
            aria-label={\`\${label}: hex value\`}
          />
          {value && (
            <${Button} type="button" variant="ghost" size="sm" onClick={() => onChange("")}>
              Clear
            </${Button}>
          )}
        </div>
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={\`\${label}: presets\`}>
          {SWATCHES.map((swatch) => (
            <button
              key={swatch}
              type="button"
              onClick={() => onChange(swatch)}
              aria-label={swatch}
              aria-pressed={color === swatch}
              className={${cn}("w-6 h-6 rounded border border-border/50", color === swatch && "ring-2 ring-primary ring-offset-1 ring-offset-background")}
              style={{ background: swatch }}
            />
          ))}
        </div>
      </div>
      {text.trim() !== "" && !${normalizeHexColor}(text) && <p className="text-xs text-rose-custom">Write the color as #RRGGBB</p>}
      {error && <p className="text-xs text-rose-custom">{error}</p>}
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeColorField;
