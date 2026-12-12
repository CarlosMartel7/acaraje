import { code, imp } from "ts-poet";

const useEffect = imp("useEffect@react")
const useId = imp("useId@react")
const useState = imp("useState@react")
const createPortal = imp("createPortal@react-dom")
const AlertCircle = imp("AlertCircle@lucide-react")
const Bookmark = imp("Bookmark@lucide-react")
const Loader2 = imp("Loader2@lucide-react")
const Button = imp("Button@@/components/ui/button")
const Card = imp("Card@@/components/ui/card")
const Input = imp("Input@@/components/ui/input")
const ConfirmDialog = imp("ConfirmDialog@@/components/ui/confirm-dialog")
const Select = imp("Select@@/components/ui/select")
const SelectContent = imp("SelectContent@@/components/ui/select")
const SelectItem = imp("SelectItem@@/components/ui/select")
const SelectTrigger = imp("SelectTrigger@@/components/ui/select")
const SelectValue = imp("SelectValue@@/components/ui/select")
const notify = imp("notify@@/lib/notify")
const MAX_PRESET_NAME_LENGTH = imp("MAX_PRESET_NAME_LENGTH@@/lib/presets/contract")
const presetNameKey = imp("presetNameKey@@/lib/presets/contract")
const PresetSettings = imp("t:PresetSettings@@/lib/presets/contract")
const TablePreset = imp("t:TablePreset@@/lib/presets/contract")
const PresetSource = imp("t:PresetSource@@/lib/presets/sources")
const PresetIssue = imp("t:PresetIssue@@/lib/presets/sources")
const checkPresetSettings = imp("checkPresetSettings@@/lib/presets/sources")
const defaultSettings = imp("defaultSettings@@/lib/presets/sources")
const sameSettings = imp("sameSettings@@/lib/presets/sources")
const usePresets = imp("usePresets@@/query/hooks/use-presets")
const useCreatePreset = imp("useCreatePreset@@/query/hooks/use-presets")
const useUpdatePreset = imp("useUpdatePreset@@/query/hooks/use-presets")
const useRenamePreset = imp("useRenamePreset@@/query/hooks/use-presets")
const useDeletePreset = imp("useDeletePreset@@/query/hooks/use-presets")
const isDuplicatePresetName = imp("isDuplicatePresetName@@/query/hooks/use-presets")

/**
 * The presets of one table: choose one to apply, see whether the table still matches it, update
 * it, save the table as a new preset, rename, delete, or go back to the table's defaults. Nothing
 * here writes a preset implicitly: changing the table only marks the applied preset as modified.
 * A preset that no longer fits the table is applied only after the admin reviews what changes.
 * When presets can't be used (public or failing storage, a bad document) the bar says why and the
 * table keeps working.
 */
export const writePresetBar = () => code`
export interface PresetBarProps {
  source: ${PresetSource};
  /** The settings on screen. */
  settings: ${PresetSettings};
  /** The applied preset, from the table's address. */
  presetId: string | null;
  /** Shows \`settings\` from page 1 with no selected rows, applied from \`presetId\` (or none). */
  onApply: (settings: ${PresetSettings}, presetId: string | null) => void;
  /** Links the settings on screen to a preset, or to none, without changing them. */
  onAssociate: (presetId: string | null) => void;
}

const errorText = (err: unknown) => (err instanceof Error && err.message ? err.message : "Try again.");

type NameDialogState = { mode: "save" } | { mode: "rename"; preset: ${TablePreset} };

export function PresetBar({ source, settings, presetId, onApply, onAssociate }: PresetBarProps) {
  const list = ${usePresets}(source.key);
  const createPreset = ${useCreatePreset}();
  const updatePreset = ${useUpdatePreset}();
  const renamePreset = ${useRenamePreset}();
  const deletePreset = ${useDeletePreset}();

  const ready = list.data?.status === "ready";
  const presets: ${TablePreset}[] = list.data?.status === "ready" ? list.data.presets : [];
  const active = presetId ? presets.find((preset) => preset.id === presetId) ?? null : null;
  const modified = active !== null && !${sameSettings}(settings, active.settings);
  const isDefault = ${sameSettings}(settings, ${defaultSettings}(source));

  const [naming, setNaming] = ${useState}<NameDialogState | null>(null);
  const [reviewing, setReviewing] = ${useState}<{ preset: ${TablePreset}; issues: ${PresetIssue}[]; settings: ${PresetSettings} } | null>(null);
  const [deleting, setDeleting] = ${useState}<${TablePreset} | null>(null);

  // The applied preset was deleted (here or by another admin): the settings stay, the link goes.
  // Only a settled list counts: one being read again may not hold a preset saved a moment ago.
  const settled = ready && !list.isFetching;
  ${useEffect}(() => {
    if (settled && presetId && !active) onAssociate(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settled, presetId, active]);

  /** Applies a preset as saved, or asks first when some of its settings no longer fit the table. */
  const choose = (preset: ${TablePreset}) => {
    const check = ${checkPresetSettings}(preset.settings, source);
    if (check.issues.length > 0) setReviewing({ preset, issues: check.issues, settings: check.settings });
    else onApply(check.settings, preset.id);
  };

  const update = async (preset: ${TablePreset}) => {
    try {
      await ${notify}.track(updatePreset.mutateAsync({ id: preset.id, settings }), {
        loading: "Updating " + preset.name + "…",
        success: "Updated " + preset.name,
        error: (err) => ({ title: "Couldn't update " + preset.name, description: errorText(err) }),
      });
      onAssociate(preset.id);
    } catch {
      // Reported by the toast; the table keeps its settings.
    }
  };

  const remove = async (preset: ${TablePreset}) => {
    try {
      await ${notify}.track(deletePreset.mutateAsync(preset.id), {
        loading: "Deleting " + preset.name + "…",
        success: "Deleted " + preset.name,
        error: (err) => ({ title: "Couldn't delete " + preset.name, description: errorText(err) }),
      });
      if (preset.id === presetId) onAssociate(null);
    } catch {
      // Reported by the toast.
    }
    setDeleting(null);
  };

  const busy = createPreset.isPending || updatePreset.isPending || renamePreset.isPending || deletePreset.isPending;
  const unavailable = list.data?.status === "unavailable" ? list.data.message : list.error ? "Presets couldn't be loaded: " + errorText(list.error) : null;

  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Presets">
      <${Bookmark} className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
      {unavailable ? (
        <span className="flex items-start gap-1.5 text-xs text-amber-500" role="status">
          <${AlertCircle} className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
          <span>{unavailable} The table works as usual.</span>
        </span>
      ) : (
        <>
          <${Select}
            value={active?.id ?? ""}
            disabled={!ready || presets.length === 0}
            onValueChange={(id: string) => {
              const preset = presets.find((candidate) => candidate.id === id);
              if (preset) choose(preset);
            }}
          >
            <${SelectTrigger} className="h-8 w-56 text-xs" aria-label="Preset">
              <${SelectValue} placeholder={!ready ? "Loading presets…" : presets.length === 0 ? "No presets yet" : "Choose a preset"} />
            </${SelectTrigger}>
            <${SelectContent}>
              {presets.map((preset) => (
                <${SelectItem} key={preset.id} value={preset.id} className="text-xs">
                  {preset.name}
                </${SelectItem}>
              ))}
            </${SelectContent}>
          </${Select}>
          {modified && (
            <span className="rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[11px] text-amber-500" title="The table differs from the preset's saved settings">
              Modified
            </span>
          )}
          {active && modified && (
            <>
              <${Button} variant="outline" size="sm" disabled={busy} onClick={() => void update(active)}>
                Update preset
              </${Button}>
              <${Button} variant="ghost" size="sm" disabled={busy} onClick={() => choose(active)}>
                Reapply
              </${Button}>
            </>
          )}
          <${Button} variant="outline" size="sm" disabled={!ready || busy} onClick={() => setNaming({ mode: "save" })}>
            {active ? "Save as new" : "Save preset"}
          </${Button}>
          {active && (
            <>
              <${Button} variant="ghost" size="sm" disabled={busy} onClick={() => setNaming({ mode: "rename", preset: active })}>
                Rename
              </${Button}>
              <${Button} variant="ghost" size="sm" disabled={busy} className="text-red-400 hover:text-red-300" onClick={() => setDeleting(active)}>
                Delete
              </${Button}>
            </>
          )}
        </>
      )}
      {(active || presetId || !isDefault) && (
        <${Button} variant="ghost" size="sm" title="Back to the table's default settings, with no preset" onClick={() => onApply(${defaultSettings}(source), null)}>
          Clear
        </${Button}>
      )}

      {naming && (
        <NameDialog
          state={naming}
          source={source}
          presets={presets}
          settings={settings}
          onSaved={(preset) => {
            setNaming(null);
            onAssociate(preset.id);
          }}
          onCancel={() => setNaming(null)}
          createPreset={createPreset.mutateAsync}
          updatePreset={updatePreset.mutateAsync}
          renamePreset={renamePreset.mutateAsync}
        />
      )}
      <${ConfirmDialog}
        open={reviewing !== null}
        title={reviewing ? "Review " + reviewing.preset.name + " before applying" : ""}
        description={
          reviewing && (
            <div className="space-y-2">
              <p>Some of this preset's settings no longer fit {source.label}. Applying it leaves them out:</p>
              <ul className="list-disc space-y-1 pl-4">
                {reviewing.issues.map((issue, index) => (
                  <li key={index}>{issue.message}</li>
                ))}
              </ul>
              <p>The saved preset stays as it is until you update it.</p>
            </div>
          )
        }
        confirmLabel="Apply corrected settings"
        onConfirm={() => {
          if (reviewing) onApply(reviewing.settings, reviewing.preset.id);
          setReviewing(null);
        }}
        onCancel={() => setReviewing(null)}
      />
      <${ConfirmDialog}
        open={deleting !== null}
        title={deleting ? "Delete the preset " + deleting.name + "?" : ""}
        description="Every admin loses this preset. The table keeps the settings it shows now."
        confirmLabel="Delete preset"
        tone="destructive"
        busy={deletePreset.isPending}
        onConfirm={() => deleting && void remove(deleting)}
        onCancel={() => setDeleting(null)}
      />
    </div>
  );
}

type Mutate<I> = (input: I) => Promise<${TablePreset}>;

/**
 * Names a new preset or renames one. A name the table already uses is refused by the server and
 * never overwritten: the dialog offers to update that preset with the table's settings instead.
 */
function NameDialog({
  state,
  source,
  presets,
  settings,
  onSaved,
  onCancel,
  createPreset,
  updatePreset,
  renamePreset,
}: {
  state: NameDialogState;
  source: ${PresetSource};
  presets: ${TablePreset}[];
  settings: ${PresetSettings};
  onSaved: (preset: ${TablePreset}) => void;
  onCancel: () => void;
  createPreset: Mutate<{ source: string; name: string; settings: ${PresetSettings} }>;
  updatePreset: Mutate<{ id: string; settings: ${PresetSettings} }>;
  renamePreset: Mutate<{ id: string; name: string }>;
}) {
  const titleId = ${useId}();
  const [name, setName] = ${useState}(state.mode === "rename" ? state.preset.name : "");
  const [error, setError] = ${useState}<string | null>(null);
  const [taken, setTaken] = ${useState}<${TablePreset} | null>(null);
  const [pending, setPending] = ${useState}(false);

  ${useEffect}(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && !pending) onCancel();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [pending, onCancel]);

  const run = async (work: () => Promise<${TablePreset}>) => {
    setPending(true);
    setError(null);
    try {
      const preset = await work();
      ${notify}.success(state.mode === "rename" ? "Renamed to " + preset.name : "Saved " + preset.name);
      onSaved(preset);
    } catch (err) {
      const key = ${presetNameKey}(name);
      if (${isDuplicatePresetName}(err)) {
        const existing = presets.find((preset) => ${presetNameKey}(preset.name) === key && (state.mode === "save" || preset.id !== state.preset.id)) ?? null;
        setTaken(state.mode === "save" ? existing : null);
      }
      setError(errorText(err));
    } finally {
      setPending(false);
    }
  };

  const submit = () =>
    run(() =>
      state.mode === "rename"
        ? renamePreset({ id: state.preset.id, name })
        : createPreset({ source: source.key, name, settings }),
    );

  const trimmed = name.trim();
  return ${createPortal}(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/60" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <${Card} className="mx-4 w-full max-w-md space-y-4 bg-background p-6 shadow-2xl">
        <div className="space-y-1">
          <p id={titleId} className="text-sm font-semibold">
            {state.mode === "rename" ? "Rename " + state.preset.name : "Save the table as a preset"}
          </p>
          <p className="text-xs text-muted-foreground">
            {state.mode === "rename"
              ? "Every admin sees the new name."
              : "Saves the search, filters, sorting, columns and page size shown now, for every admin of the panel."}
          </p>
        </div>
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            if (trimmed && !pending) void submit();
          }}
        >
          <${Input}
            autoFocus
            value={name}
            maxLength={${MAX_PRESET_NAME_LENGTH}}
            placeholder="Preset name"
            aria-label="Preset name"
            onChange={(event) => {
              setName(event.target.value);
              setError(null);
              setTaken(null);
            }}
          />
          {error && (
            <p className="flex items-start gap-1.5 text-xs text-red-400" role="alert">
              <${AlertCircle} className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
              {error}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <${Button} type="submit" disabled={!trimmed || pending} className="flex-1">
              {pending && <${Loader2} className="h-3.5 w-3.5 animate-spin" />}
              {state.mode === "rename" ? "Rename" : "Save"}
            </${Button}>
            {taken && (
              <${Button} type="button" variant="outline" disabled={pending} onClick={() => void run(() => updatePreset({ id: taken.id, settings }))}>
                Update {taken.name} instead
              </${Button}>
            )}
            <${Button} type="button" variant="ghost" disabled={pending} onClick={onCancel}>
              Cancel
            </${Button}>
          </div>
        </form>
      </${Card}>
    </div>,
    document.body,
  );
}
`.toString({ prefix: '"use client";' });

export default writePresetBar;
