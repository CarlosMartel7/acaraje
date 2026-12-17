import { code, imp } from "ts-poet";

const React = imp("React*react")
const cn = imp("cn@@/lib/utils")

/** components/ui/textarea.tsx: the multi-line counterpart of Input, styled the same way for forms. */
export const writeTextareaComponent = () => code`
const Textarea = ${React}.forwardRef<HTMLTextAreaElement, ${React}.ComponentProps<"textarea">>(
  ({ className, ...props }, ref) => {
    return (
      <textarea
        className={${cn}(
          "flex min-h-20 w-full rounded-lg border border-input bg-muted px-3.5 py-2.5 text-sm text-foreground transition-colors",
          "placeholder:text-muted-foreground/70",
          "focus:outline-none focus:border-primary focus:ring-[3px] focus:ring-primary/20",
          "disabled:cursor-not-allowed disabled:opacity-50",
          className
        )}
        ref={ref}
        {...props}
      />
    );
  }
);
Textarea.displayName = "Textarea";

export { Textarea };
`.toString({ prefix: "// @ts-nocheck" });

export default writeTextareaComponent;
