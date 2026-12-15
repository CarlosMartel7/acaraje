import { code, imp } from "ts-poet";

const useState = imp("useState@react");
const useQuery = imp("useQuery@@tanstack/react-query");
const AlertCircle = imp("AlertCircle@lucide-react");
const Download = imp("Download@lucide-react");
const ExternalLink = imp("ExternalLink@lucide-react");
const FileText = imp("FileText@lucide-react");
const ImageOff = imp("ImageOff@lucide-react");
const Loader2 = imp("Loader2@lucide-react");
const RotateCw = imp("RotateCw@lucide-react");
const Button = imp("Button@@/components/ui/button");
const driveFileUrl = imp("driveFileUrl@@/lib/storage/file-url");
const isExternalUrl = imp("isExternalUrl@@/lib/crud/field-values");
const referenceName = imp("referenceName@@/lib/crud/field-values");
const formatFileSize = imp("formatFileSize@@/lib/crud/field-values");

// How a record form shows one selected file. A stored file is described by a HEAD request to the
// panel's file route (metadata only, signed-in session) and displayed or downloaded through that
// route, whatever the provider or access mode. An external URL is only ever loaded by the browser:
// the panel's server never fetches it. Missing and unreachable files keep their reference: the
// admin decides whether to remove or replace it.
export const writeFilePreview = () => code`
export type StoredFileStatus =
  | { state: "found"; contentType: string; size: number | null }
  | { state: "missing" }
  | { state: "unavailable"; status: number | null };

/** What the panel's file route says about the file at \`key\`, from its HEAD answer. */
export async function storedFileStatus(key: string): Promise<StoredFileStatus> {
  let response: Response;
  try {
    response = await fetch(${driveFileUrl}(key), { method: "HEAD", cache: "no-store" });
  } catch {
    return { state: "unavailable", status: null };
  }
  if (response.status === 404) return { state: "missing" };
  if (!response.ok) return { state: "unavailable", status: response.status };
  const length = response.headers.get("Content-Length");
  return { state: "found", contentType: response.headers.get("Content-Type") ?? "application/octet-stream", size: length === null ? null : Number(length) };
}

export interface FilePreviewProps {
  reference: string;
  media: "image" | "document";
}

export function FilePreview({ reference, media }: FilePreviewProps) {
  return ${isExternalUrl}(reference) ? <ExternalPreview url={reference} media={media} /> : <StoredPreview path={reference} media={media} />;
}

function Thumbnail({ src, name, onError }: { src: string; name: string; onError: () => void }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element -- a stored or external file, not a static asset
    <img src={src} alt={name} loading="lazy" referrerPolicy="no-referrer" onError={onError} className="h-12 w-12 shrink-0 rounded border border-border/50 object-cover bg-muted" />
  );
}

function ExternalPreview({ url, media }: { url: string; media: "image" | "document" }) {
  const [broken, setBroken] = ${useState}(false);
  const name = ${referenceName}(url);
  return (
    <div className="flex items-center gap-3 min-w-0">
      {media === "image" && !broken ? (
        <Thumbnail src={url} name={name} onError={() => setBroken(true)} />
      ) : (
        <span className="h-12 w-12 shrink-0 rounded border border-border/50 bg-muted flex items-center justify-center">
          {media === "image" ? <${ImageOff} className="w-4 h-4 text-muted-foreground" /> : <${FileText} className="w-4 h-4 text-muted-foreground" />}
        </span>
      )}
      <div className="min-w-0">
        <a href={url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 truncate font-mono text-xs hover:underline">
          {name}
          <${ExternalLink} className="w-3 h-3 shrink-0" />
        </a>
        <p className="text-[11px] text-muted-foreground">{broken ? "The image couldn't be loaded from this URL." : "External URL"}</p>
      </div>
    </div>
  );
}

function StoredPreview({ path, media }: { path: string; media: "image" | "document" }) {
  const status = ${useQuery}({ queryKey: ["drive-file-status", path], queryFn: () => storedFileStatus(path), staleTime: 30_000 });
  const [broken, setBroken] = ${useState}(false);
  const name = ${referenceName}(path);
  const info = status.data;

  let detail: React.ReactNode = null;
  if (status.isPending) {
    detail = (
      <span className="flex items-center gap-1">
        <${Loader2} className="w-3 h-3 animate-spin" /> Checking storage…
      </span>
    );
  } else if (info?.state === "missing") {
    detail = <span className="text-amber-300">Not found in storage. Remove it or pick another file.</span>;
  } else if (!info || info.state === "unavailable") {
    detail = (
      <span className="flex items-center gap-1 text-amber-300">
        {info?.status === 401 ? "Sign in again to see this file." : "Storage couldn't be reached."}
        <${Button} type="button" variant="ghost" size="icon-sm" onClick={() => status.refetch()} aria-label={\`Check \${name} again\`}>
          <${RotateCw} className="w-3 h-3" />
        </${Button}>
      </span>
    );
  } else {
    detail = (
      <span>
        {info.contentType}
        {info.size !== null && \` · \${${formatFileSize}(info.size)}\`}
      </span>
    );
  }

  const found = info?.state === "found";
  return (
    <div className="flex items-center gap-3 min-w-0">
      {media === "image" && found && !broken ? (
        <Thumbnail src={${driveFileUrl}(path)} name={name} onError={() => setBroken(true)} />
      ) : (
        <span className="h-12 w-12 shrink-0 rounded border border-border/50 bg-muted flex items-center justify-center">
          {found && media === "document" ? (
            <${FileText} className="w-4 h-4 text-muted-foreground" />
          ) : found ? (
            <${ImageOff} className="w-4 h-4 text-muted-foreground" />
          ) : (
            <${AlertCircle} className="w-4 h-4 text-muted-foreground" />
          )}
        </span>
      )}
      <div className="min-w-0 flex-1">
        <p className="truncate font-mono text-xs" title={path}>
          {name}
        </p>
        <p className="text-[11px] text-muted-foreground">{detail}</p>
      </div>
      {found && (
        <a href={${driveFileUrl}(path, { download: true })} className="shrink-0 text-muted-foreground hover:text-foreground" aria-label={\`Download \${name}\`} title="Download">
          <${Download} className="w-4 h-4" />
        </a>
      )}
    </div>
  );
}
`.toString({ prefix: '"use client";' });

export default writeFilePreview;
