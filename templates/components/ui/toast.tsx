import { code, imp } from "ts-poet";

const Toast = imp("Toast@@base-ui/react/toast")
const CircleCheck = imp("CircleCheck@lucide-react")
const CircleX = imp("CircleX@lucide-react")
const Shrimp = imp("Shrimp@lucide-react")
const TriangleAlert = imp("TriangleAlert@lucide-react")
const X = imp("X@lucide-react")
const buttonVariants = imp("buttonVariants@@/components/ui/button")
const cn = imp("cn@@/lib/utils")
const TOAST_LIMIT = imp("TOAST_LIMIT@@/lib/notify")
const toastManager = imp("toastManager@@/lib/notify")
const notify = imp("notify@@/lib/notify")
const useLayoutEffect = imp("useLayoutEffect@react")

// The panel's single Toaster (shadcn/ui's Base UI Toast), mounted once in app/layout.tsx so toasts
// survive client navigation. Every status shares the same neutral surface; only the icon tells them
// apart. The stack sits at the bottom right on desktop and spans the bottom on narrow screens, newest
// nearest the edge.
export const writeToastComponent = () => code`
function ToastIcon({ type }: { type?: string }) {
  const className = "mt-0.5 h-4 w-4 shrink-0";
  if (type === "success") return <${CircleCheck} aria-hidden className={${cn}(className, "text-success")} />;
  if (type === "alert") return <${TriangleAlert} aria-hidden className={${cn}(className, "text-warning")} />;
  if (type === "error") return <${CircleX} aria-hidden className={${cn}(className, "text-destructive")} />;
  if (type === "loading") return <LoadingShrimp className={className} />;
  return null;
}

// The sidebar's shrimp, its gray stroke swept by orange while an action is pending; a static orange
// shrimp when the user prefers reduced motion.
function LoadingShrimp({ className }: { className: string }) {
  return (
    <span aria-hidden className={${cn}(className, "relative")}>
      <${Shrimp} className="absolute inset-0 h-4 w-4 text-muted-foreground" />
      <${Shrimp} className="absolute inset-0 h-4 w-4 animate-shrimp-sweep text-primary motion-reduce:animate-none" />
    </span>
  );
}

function ToastList() {
  const { toasts } = ${Toast}.useToastManager();
  ${useLayoutEffect}(() => {
    ${notify}.syncActionVisibility(toasts);
  }, [toasts]);
  ${useLayoutEffect}(() => () => ${notify}.syncActionVisibility([]), []);

  return toasts.map((toast) => (
    <${Toast}.Root
      key={toast.id}
      toast={toast}
      className={${cn}(
        "pointer-events-auto relative flex w-full items-start gap-3 rounded-xl border border-border bg-popover py-3 pl-3.5 pr-10 text-popover-foreground shadow-xl shadow-black/40 outline-none",
        "focus-visible:ring-2 focus-visible:ring-ring/60",
        "[transform:translateX(var(--toast-swipe-movement-x))_translateY(var(--toast-swipe-movement-y))] transition-[transform,opacity] duration-300 ease-out motion-reduce:transition-none",
        "data-[starting-style]:opacity-0 data-[starting-style]:[transform:translateY(1rem)]",
        "data-[ending-style]:opacity-0",
        "data-[ending-style]:data-[swipe-direction=right]:[transform:translateX(calc(var(--toast-swipe-movement-x)+110%))]",
        "data-[ending-style]:data-[swipe-direction=down]:[transform:translateY(calc(var(--toast-swipe-movement-y)+110%))]",
        "data-[limited]:hidden",
      )}
    >
      <ToastIcon type={toast.type} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <${Toast}.Title className="text-sm font-medium leading-5" />
        <${Toast}.Description className="text-xs leading-5 text-muted-foreground" />
      </div>
      <${Toast}.Action className={${cn}(${buttonVariants}({ variant: "outline", size: "sm" }), "-my-0.5 h-7 shrink-0 px-2.5")} />
      <${Toast}.Close
        aria-label="Dismiss notification"
        className="absolute right-2 top-2 rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/60"
      >
        <${X} aria-hidden className="h-3.5 w-3.5" />
      </${Toast}.Close>
    </${Toast}.Root>
  ));
}

export function Toaster() {
  return (
    <${Toast}.Provider toastManager={${toastManager}} limit={${TOAST_LIMIT}}>
      <${Toast}.Portal>
        {/* While the pointer or focus is on the stack, Base UI pauses the toasts' timers and notify
            pauses their actions' offer countdowns (Undo stays available until they leave). */}
        <${Toast}.Viewport
          className="pointer-events-none fixed inset-x-3 bottom-3 z-[100] flex flex-col-reverse gap-2 outline-none sm:inset-x-auto sm:bottom-4 sm:right-4 sm:w-[380px]"
          onMouseEnter={() => ${notify}.pauseActions("pointer", true)}
          onMouseLeave={() => ${notify}.pauseActions("pointer", false)}
          onFocus={() => ${notify}.pauseActions("focus", true)}
          onBlur={(event) => {
            if (!event.currentTarget.contains(event.relatedTarget as Node | null)) ${notify}.pauseActions("focus", false);
          }}
        >
          <ToastList />
        </${Toast}.Viewport>
      </${Toast}.Portal>
    </${Toast}.Provider>
  );
}
`.toString({ prefix: '// @ts-nocheck\n"use client";' });

export default writeToastComponent;
