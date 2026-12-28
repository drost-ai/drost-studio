import { createContext } from "react";

export type FileChipKind =
  | "ts"
  | "js"
  | "md"
  | "agent"
  | "rs"
  | "css"
  | "data"
  | "file";

export type FileLinkOpenOptions = {
  baseDir?: string;
  preferPanel?: boolean;
  openInEditor?: boolean;
};

export type FileLinkContextValue = {
  enabled: boolean;
  baseDir?: string;
  openFileLink: (target: string, options?: FileLinkOpenOptions) => void;
  onFragmentClick?: (slug: string) => void;
};

export const FileLinkContext = createContext<FileLinkContextValue | null>(null);

export function headingSlug(raw: string): string {
  return raw
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_~]/g, "")
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
}

const POS_SUFFIX_RE =
  /(?::\d+(?::\d+|-\d+)?|#L\d+(?:C\d+)?(?:-L?\d+(?:C\d+)?)?)$/i;

function stripPositionAndClean(value: string): string {
  return value
    .trim()
    .replace(/^file:\/\//i, "")
    .replace(/^sandbox:/i, "")
    .replace(POS_SUFFIX_RE, "")
    .replace(/[?#].*$/, "")
    .replaceAll("\\", "/")
    .replace(/^\.\//, "")
    .replace(/\/+$/, "");
}

/**
 * Matches T3's `isMarkdownFileLinkLabel`: true when a Markdown link's visible label
 * names the destination file (so it renders as an icon file chip like `M↓ architecture.md`),
 * false when the label is prose (like `[primer](./primer.md)`, which renders as an inline cyan text link).
 */
export function isFileChipLabel(label: string, href: string): boolean {
  const cleanLabel = stripPositionAndClean(label);
  const cleanHref = stripPositionAndClean(href);
  if (!cleanLabel || !cleanHref) return false;
  if (cleanLabel === cleanHref || cleanHref.endsWith(`/${cleanLabel}`)) {
    return true;
  }
  const lowerLabel = cleanLabel.toLowerCase();
  const lowerHref = cleanHref.toLowerCase();
  return lowerLabel === lowerHref || lowerHref.endsWith(`/${lowerLabel}`);
}

/**
 * Matches T3's `inlineCodeFilePathCandidate` visual rule:
 * inline backtick code renders as a blue icon chip when it has a path separator (`/`, `./`, `~/`)
 * or a `:line` / `#L12` position suffix (`src/Controls.tsx:42`, `docs/architecture.md`).
 * Bare filenames without `/` or `:line` (`package.json`, `cordis.patch.yml`) stay styled as
 * neutral inline code pills while remaining clickable when a workspace is active.
 */
export function hasExplicitFileLinkShape(rawCode: string): boolean {
  const trimmed = rawCode.trim();
  return trimmed.includes("/") || POS_SUFFIX_RE.test(trimmed);
}

export function dirnameOfRelPath(relPath: string): string {
  const idx = relPath.lastIndexOf("/");
  return idx > 0 ? relPath.slice(0, idx) : "";
}
