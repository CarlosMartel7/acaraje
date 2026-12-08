import { code, imp } from "ts-poet";

const React = imp("React*react")
const TooltipPrimitive = imp("TooltipPrimitive*@radix-ui/react-tooltip")
const cn = imp("cn@@/lib/utils")

// shadcn/ui Tooltip over Radix. Each Tooltip carries its own provider, so it works anywhere
// without wrapping the app.
export const writeTooltipComponent = () => code`
function TooltipProvider({ delayDuration = 0, ...props }: ${React}.ComponentProps<typeof ${TooltipPrimitive}.Provider>) {
  return <${TooltipPrimitive}.Provider data-slot="tooltip-provider" delayDuration={delayDuration} {...props} />;
}

function Tooltip(props: ${React}.ComponentProps<typeof ${TooltipPrimitive}.Root>) {
  return (
    <TooltipProvider>
      <${TooltipPrimitive}.Root data-slot="tooltip" {...props} />
    </TooltipProvider>
  );
}

function TooltipTrigger(props: ${React}.ComponentProps<typeof ${TooltipPrimitive}.Trigger>) {
  return <${TooltipPrimitive}.Trigger data-slot="tooltip-trigger" {...props} />;
}

function TooltipContent({
  className,
  sideOffset = 4,
  children,
  ...props
}: ${React}.ComponentProps<typeof ${TooltipPrimitive}.Content>) {
  return (
    <${TooltipPrimitive}.Portal>
      <${TooltipPrimitive}.Content
        data-slot="tooltip-content"
        sideOffset={sideOffset}
        className={${cn}(
          "z-50 max-w-xs rounded-md border border-border/50 bg-popover px-3 py-1.5 text-xs text-popover-foreground shadow-md",
          "animate-in fade-in-0 zoom-in-95 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=closed]:zoom-out-95",
          className
        )}
        {...props}
      >
        {children}
      </${TooltipPrimitive}.Content>
    </${TooltipPrimitive}.Portal>
  );
}

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };
`.toString({ prefix: '"use client";' });

export default writeTooltipComponent;
