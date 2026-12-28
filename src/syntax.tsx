import type { ReactNode } from "react";

export type GrammarId =
  | "text"
  | "bash"
  | "sql"
  | "json"
  | "http"
  | "html"
  | "css"
  | "js"
  | "ts"
  | "python"
  | "rust"
  | "go"
  | "yaml"
  | "toml"
  | "markdown"
  | "dockerfile"
  | "diff"
  | "clike";

export type IconTokenId =
  | "bash"
  | "sql"
  | "json"
  | "html"
  | "css"
  | "ts"
  | "tsx"
  | "js"
  | "jsx"
  | "python"
  | "rust"
  | "go"
  | "yaml"
  | "toml"
  | "markdown"
  | "agent"
  | "docker"
  | "clike"
  | "file";

export type LanguageMeta = {
  rawLanguage: string;
  displayLanguage: string;
  fenceTitle: string | null;
  grammar: GrammarId;
  iconToken: IconTokenId | null;
};

const ICON_COLORS_DARK: Record<IconTokenId, string> = {
  bash: "#5ecc71",
  sql: "#d568ea",
  json: "#ffa359",
  html: "#ffa359",
  css: "#9d6afb",
  ts: "#69b1ff",
  tsx: "#68cdf2",
  js: "#ffd452",
  jsx: "#68cdf2",
  python: "#69b1ff",
  rust: "#ffa359",
  go: "#68cdf2",
  yaml: "#ff6762",
  toml: "#ffa359",
  markdown: "#5ecc71",
  agent: "#5ca8ee",
  docker: "#69b1ff",
  clike: "#69b1ff",
  file: "#9ba2b0",
};

export function parseFenceInfo(info: string): LanguageMeta {
  const trimmed = info.trim();
  if (!trimmed) {
    return {
      rawLanguage: "",
      displayLanguage: "text",
      fenceTitle: null,
      grammar: "text",
      iconToken: null,
    };
  }
  const titleAttr =
    trimmed.match(/(?:^|\s)(?:title|file|filename)=(?:"([^"]+)"|'([^']+)'|(\S+))/i);
  let fenceTitle = titleAttr
    ? (titleAttr[1] || titleAttr[2] || titleAttr[3] || "").trim() || null
    : null;
  const firstToken =
    trimmed
      .split(/\s+/)[0]
      ?.replace(/^language-/, "")
      .trim() || "";
  if (!fenceTitle && trimmed.includes(" ")) {
    const rest = trimmed
      .slice(firstToken.length)
      .replace(/(?:title|file|filename)=(?:"[^"]+"|'[^']+'|\S+)/gi, "")
      .trim();
    if (rest && !rest.includes(" ") && /[./]/.test(rest)) {
      fenceTitle = rest;
    }
  }
  // Sometimes fences use a filename directly as the language tag (e.g. ```src/app.ts)
  if (!fenceTitle && /[./]/.test(firstToken) && !firstToken.startsWith(".")) {
    const ext = firstToken.split(".").pop()?.toLowerCase() || "";
    const byExt = resolveLanguageById(ext);
    if (byExt.grammar !== "text" || firstToken.includes("/")) {
      return {
        rawLanguage: ext || firstToken,
        displayLanguage: ext || "text",
        fenceTitle: firstToken,
        grammar: byExt.grammar,
        iconToken: resolveIconTokenForPath(firstToken) || byExt.iconToken,
      };
    }
  }
  const resolved = resolveLanguageById(firstToken);
  return {
    rawLanguage: firstToken,
    displayLanguage: firstToken.toLowerCase() || "text",
    fenceTitle,
    grammar: resolved.grammar,
    iconToken: fenceTitle
      ? resolveIconTokenForPath(fenceTitle) || resolved.iconToken
      : resolved.iconToken,
  };
}

export function resolveLanguageById(lang: string): {
  grammar: GrammarId;
  iconToken: IconTokenId | null;
} {
  const l = lang.trim().toLowerCase();
  if (!l || l === "text" || l === "txt" || l === "plain" || l === "plaintext") {
    return { grammar: "text", iconToken: null };
  }
  if (
    l === "bash" ||
    l === "sh" ||
    l === "zsh" ||
    l === "fish" ||
    l === "shell" ||
    l === "shellscript" ||
    l === "console" ||
    l === "terminal"
  ) {
    return { grammar: "bash", iconToken: "bash" };
  }
  if (
    l === "sql" ||
    l === "psql" ||
    l === "postgres" ||
    l === "postgresql" ||
    l === "pgsql" ||
    l === "sqlite" ||
    l === "mysql" ||
    l === "plpgsql"
  ) {
    return { grammar: "sql", iconToken: "sql" };
  }
  if (l === "json" || l === "jsonc" || l === "json5" || l === "jsonl" || l === "ndjson") {
    return { grammar: "json", iconToken: "json" };
  }
  if (l === "http" || l === "https") {
    return { grammar: "http", iconToken: null };
  }
  if (l === "html" || l === "htm" || l === "xml" || l === "svg" || l === "xhtml") {
    return { grammar: "html", iconToken: "html" };
  }
  if (l === "css" || l === "scss" || l === "sass" || l === "less") {
    return { grammar: "css", iconToken: "css" };
  }
  if (l === "ts" || l === "typescript" || l === "mts" || l === "cts") {
    return { grammar: "ts", iconToken: "ts" };
  }
  if (l === "tsx") {
    return { grammar: "ts", iconToken: "tsx" };
  }
  if (l === "js" || l === "javascript" || l === "mjs" || l === "cjs") {
    return { grammar: "js", iconToken: "js" };
  }
  if (l === "jsx") {
    return { grammar: "js", iconToken: "jsx" };
  }
  if (l === "py" || l === "python" || l === "python3") {
    return { grammar: "python", iconToken: "python" };
  }
  if (l === "rs" || l === "rust") {
    return { grammar: "rust", iconToken: "rust" };
  }
  if (l === "go" || l === "golang") {
    return { grammar: "go", iconToken: "go" };
  }
  if (l === "yaml" || l === "yml") {
    return { grammar: "yaml", iconToken: "yaml" };
  }
  if (l === "toml" || l === "ini" || l === "conf" || l === "cfg" || l === "env") {
    return { grammar: "toml", iconToken: l === "toml" ? "toml" : null };
  }
  if (l === "md" || l === "markdown" || l === "mdx") {
    return { grammar: "markdown", iconToken: "markdown" };
  }
  if (l === "dockerfile" || l === "docker" || l === "containerfile") {
    return { grammar: "dockerfile", iconToken: "docker" };
  }
  if (l === "diff" || l === "patch") {
    return { grammar: "diff", iconToken: null };
  }
  if (
    [
      "c",
      "h",
      "cpp",
      "cc",
      "cxx",
      "hpp",
      "cs",
      "csharp",
      "java",
      "kt",
      "kotlin",
      "swift",
      "rb",
      "ruby",
      "php",
      "zig",
    ].includes(l)
  ) {
    return { grammar: "clike", iconToken: "clike" };
  }
  return { grammar: "text", iconToken: null };
}

export function resolveIconTokenForPath(rawPath: string): IconTokenId | null {
  const clean = rawPath
    .trim()
    .replace(/^file:\/\//i, "")
    .replace(/^sandbox:/i, "")
    .replace(/(?::\d+(?::\d+|-\d+)?|#.*)$/, "")
    .replace(/[?#].*$/, "")
    .replace(/\/+$/, "");
  const base = (clean.split("/").pop() || clean).toLowerCase();
  if (!base) return null;
  if (base === "agents.md" || base === "claude.md") return "agent";
  if (base === "dockerfile" || base === "containerfile" || base.startsWith("dockerfile.")) {
    return "docker";
  }
  const dot = base.lastIndexOf(".");
  const ext = dot >= 0 ? base.slice(dot + 1) : "";
  if (!ext) return null;
  return resolveLanguageById(ext).iconToken;
}

export function LanguageBadgeIcon({
  token,
  className,
}: {
  token: IconTokenId;
  className?: string;
}) {
  const color = ICON_COLORS_DARK[token] || ICON_COLORS_DARK.file;

  if (token === "bash") {
    // Exact Pierre/T3 green $_ terminal badge
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={className}
        style={{ color }}
      >
        <rect x="1.5" y="1.5" width="13" height="13" rx="3.2" fill="currentColor" />
        <path
          d="M5.6 5.3v.7m0 4v.7M6.9 6.6c0-.62-.58-1-1.3-1-.74 0-1.26.36-1.26.92 0 .53.44.78 1.24.98.82.2 1.32.45 1.32 1.04 0 .6-.55.98-1.32.98-.78 0-1.34-.38-1.36-1.02M8.9 10.4h2.7"
          stroke="#0e1410"
          strokeWidth="1.35"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (token === "sql") {
    // Exact Pierre/T3 pink/magenta database cylinder icon
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={className}
        style={{ color }}
      >
        <ellipse cx="8" cy="3.7" rx="5" ry="1.9" fill="currentColor" />
        <path
          d="M3 5.5c0 1.05 2.24 1.9 5 1.9s5-.85 5-1.9v2.3c0 1.05-2.24 1.9-5 1.9S3 8.85 3 7.8V5.5Z"
          fill="currentColor"
          fillOpacity="0.88"
        />
        <path
          d="M3 9.6c0 1.05 2.24 1.9 5 1.9s5-.85 5-1.9v2.5c0 1.05-2.24 1.9-5 1.9s-5-.85-5-1.9V9.6Z"
          fill="currentColor"
          fillOpacity="0.78"
        />
      </svg>
    );
  }

  if (token === "json") {
    // Exact Pierre/T3 orange {} curly-braces icon
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={className}
        style={{ color }}
      >
        <path
          d="M6.1 2.7c-1.2 0-1.7.55-1.7 1.6v1.85c0 .85-.45 1.45-1.35 1.65.9.2 1.35.8 1.35 1.65V11.3c0 1.05.5 1.6 1.7 1.6M9.9 2.7c1.2 0 1.7.55 1.7 1.6v1.85c0 .85.45 1.45 1.35 1.65-.9.2-1.35.8-1.35 1.65V11.3c0 1.05-.5 1.6-1.7 1.6"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (token === "html" || token === "css") {
    // Exact Pierre/T3 orange/purple # badge icon
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={className}
        style={{ color }}
      >
        <rect
          x="1.5"
          y="1.5"
          width="13"
          height="13"
          rx="3.2"
          fill="currentColor"
          fillOpacity="0.18"
        />
        <path
          d="M6.4 4.2 5.4 11.8M10.6 4.2l-1 7.6M4.2 6.6h7.8M3.9 9.5h7.8"
          stroke="currentColor"
          strokeWidth="1.45"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (token === "markdown") {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={className}
        style={{ color }}
      >
        <path
          d="M2 11.5V4.5L5 8l3-3.5v7M12.2 4.5v6.5m0 0L9.8 8.7m2.4 2.3 2.4-2.3"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (token === "agent") {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={className}
        style={{ color }}
      >
        <circle cx="8" cy="8" r="6" stroke="currentColor" strokeWidth="1.5" />
        <path
          d="M8 5.2v3.2m0 2.4h.01"
          stroke="currentColor"
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  if (token === "ts" || token === "js") {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={className}
        style={{ color }}
      >
        <rect
          x="1.75"
          y="1.75"
          width="12.5"
          height="12.5"
          rx="2.8"
          fill="currentColor"
        />
        {token === "ts" ? (
          <path
            d="M4.3 6.2h3.6M6.1 6.2v5.1M11.8 7.1c-.2-.5-.65-.8-1.35-.8-.78 0-1.3.38-1.3.95 0 .56.42.8 1.26 1.02.9.22 1.44.52 1.44 1.2 0 .74-.62 1.18-1.5 1.18-.82 0-1.38-.36-1.54-.98"
            stroke="#0d1117"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        ) : (
          <path
            d="M6.7 6.1v3.7c0 .8-.48 1.28-1.22 1.28-.56 0-.98-.28-1.15-.78M11.8 7c-.2-.48-.65-.78-1.35-.78-.78 0-1.3.38-1.3.94 0 .56.42.8 1.26 1.02.9.22 1.44.52 1.44 1.2 0 .74-.62 1.18-1.5 1.18-.82 0-1.38-.36-1.54-.98"
            stroke="#0d1117"
            strokeWidth="1.35"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        )}
      </svg>
    );
  }

  if (token === "tsx" || token === "jsx") {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={className}
        style={{ color }}
      >
        <circle cx="8" cy="8" r="1.45" fill="currentColor" />
        <ellipse
          cx="8"
          cy="8"
          rx="6.1"
          ry="2.35"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        <ellipse
          cx="8"
          cy="8"
          rx="6.1"
          ry="2.35"
          transform="rotate(60 8 8)"
          stroke="currentColor"
          strokeWidth="1.2"
        />
        <ellipse
          cx="8"
          cy="8"
          rx="6.1"
          ry="2.35"
          transform="rotate(120 8 8)"
          stroke="currentColor"
          strokeWidth="1.2"
        />
      </svg>
    );
  }

  if (token === "python" || token === "rust" || token === "go" || token === "clike") {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={className}
        style={{ color }}
      >
        <path
          d="M5.4 4.8 2.2 8l3.2 3.2M10.6 4.8 13.8 8l-3.2 3.2M9.1 3.6 6.9 12.4"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }

  if (token === "yaml" || token === "toml" || token === "docker") {
    return (
      <svg
        viewBox="0 0 16 16"
        fill="none"
        aria-hidden="true"
        className={className}
        style={{ color }}
      >
        <rect
          x="2.2"
          y="2.5"
          width="11.6"
          height="11"
          rx="2.2"
          stroke="currentColor"
          strokeWidth="1.4"
        />
        <path
          d="M5 5.8h6M5 8.2h4.2M5 10.6h5.2"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
        />
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 16 16"
      fill="none"
      aria-hidden="true"
      className={className}
      style={{ color }}
    >
      <path
        d="M4.2 2.2h5.2L12.5 5.3v8.5H4.2a1 1 0 0 1-1-1V3.2a1 1 0 0 1 1-1Z"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
      <path
        d="M9.2 2.3v3.1h3.1"
        stroke="currentColor"
        strokeWidth="1.45"
        strokeLinejoin="round"
      />
    </svg>
  );
}

// ============================================================================
// Multi-language deterministic tokenizer (Pierre Dark syntax token classes)
// ============================================================================

type SpanClass =
  | "tok-cm"
  | "tok-str"
  | "tok-esc"
  | "tok-num"
  | "tok-const"
  | "tok-kw"
  | "tok-op"
  | "tok-fn"
  | "tok-type"
  | "tok-var"
  | "tok-tag"
  | "tok-attr"
  | "tok-self"
  | "tok-param"
  | "tok-punct"
  | "tok-add"
  | "tok-del"
  | null;

type TokenPiece = { cls: SpanClass; text: string };

const MAX_HIGHLIGHT_CHARS = 96_000;
const highlightCache = new Map<string, ReactNode>();
const MAX_CACHE_SIZE = 240;

function pushPiece(out: TokenPiece[], cls: SpanClass, text: string) {
  if (!text) return;
  const prev = out.at(-1);
  if (prev && prev.cls === cls) {
    prev.text += text;
  } else {
    out.push({ cls, text });
  }
}

function piecesToNodes(pieces: TokenPiece[]): ReactNode {
  if (pieces.length === 0) return "";
  if (pieces.length === 1 && pieces[0].cls === null) return pieces[0].text;
  return pieces.map((p, idx) =>
    p.cls ? (
      <span key={idx} className={p.cls}>
        {p.text}
      </span>
    ) : (
      p.text
    ),
  );
}

const BASH_BUILTINS = new Set([
  "curl",
  "printf",
  "echo",
  "jq",
  "grep",
  "rg",
  "sed",
  "awk",
  "cat",
  "ls",
  "cd",
  "pwd",
  "mkdir",
  "rm",
  "cp",
  "mv",
  "chmod",
  "chown",
  "find",
  "xargs",
  "head",
  "tail",
  "sort",
  "uniq",
  "wc",
  "tr",
  "cut",
  "tee",
  "openssl",
  "dig",
  "nmap",
  "nc",
  "ssh",
  "scp",
  "git",
  "npm",
  "npx",
  "node",
  "python",
  "python3",
  "cargo",
  "docker",
  "kubectl",
  "export",
  "local",
  "readonly",
  "set",
  "unset",
  "source",
  "eval",
  "exec",
  "exit",
  "return",
  "sleep",
  "test",
  "true",
  "false",
]);

const BASH_CONTROL = new Set([
  "if",
  "then",
  "else",
  "elif",
  "fi",
  "for",
  "in",
  "do",
  "done",
  "while",
  "until",
  "case",
  "esac",
  "function",
]);

function tokenizeBashDoubleQuoted(
  src: string,
  start: number,
  out: TokenPiece[],
): number {
  pushPiece(out, "tok-var", '"');
  let i = start + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\" && i + 1 < src.length) {
      pushPiece(out, "tok-esc", src.slice(i, i + 2));
      i += 2;
      continue;
    }
    if (ch === '"') {
      pushPiece(out, "tok-var", '"');
      return i + 1;
    }
    if (ch === "$") {
      if (src[i + 1] === "{") {
        const close = src.indexOf("}", i + 2);
        if (close > i) {
          pushPiece(out, "tok-kw", "${");
          pushPiece(out, "tok-var", src.slice(i + 2, close));
          pushPiece(out, "tok-kw", "}");
          i = close + 1;
          continue;
        }
      }
      const m = src.slice(i).match(/^\$[A-Za-z_][A-Za-z0-9_]*|^\$[@*#?$!0-9-]/);
      if (m) {
        pushPiece(out, "tok-var", m[0]);
        i += m[0].length;
        continue;
      }
    }
    pushPiece(out, "tok-var", ch);
    i++;
  }
  return i;
}

function tokenizeBash(src: string): TokenPiece[] {
  const out: TokenPiece[] = [];
  let i = 0;
  let atCommandStart = true;
  let subshellDepth = 0;

  while (i < src.length) {
    const ch = src[i];

    if (ch === "\n") {
      pushPiece(out, null, "\n");
      atCommandStart = true;
      i++;
      continue;
    }

    if (ch === " " || ch === "\t") {
      let j = i + 1;
      while (j < src.length && (src[j] === " " || src[j] === "\t")) j++;
      pushPiece(out, null, src.slice(i, j));
      i = j;
      continue;
    }

    // Line continuation `\` at end of line keeps current command context!
    if (ch === "\\" && src[i + 1] === "\n") {
      pushPiece(out, "tok-tag", "\\");
      pushPiece(out, null, "\n");
      i += 2;
      continue;
    }

    // Comment `# ...` when at token boundary
    if (ch === "#" && (i === 0 || /[\s;|(&]/.test(src[i - 1]))) {
      const nl = src.indexOf("\n", i);
      const end = nl < 0 ? src.length : nl;
      pushPiece(out, "tok-cm", src.slice(i, end));
      i = end;
      continue;
    }

    // Single-quoted raw string (`'...'`) -> Pierre Dark #5ecc71 emerald green
    if (ch === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== "'") j++;
      if (j < src.length) j++;
      pushPiece(out, "tok-str", src.slice(i, j));
      atCommandStart = false;
      i = j;
      continue;
    }

    // Double-quoted shell string (`"..."`) -> Pierre Dark #ffa359 warm orange (matching tree-sitter-bash in T3)
    if (ch === '"') {
      i = tokenizeBashDoubleQuoted(src, i, out);
      atCommandStart = false;
      continue;
    }

    // Command substitution `$(` or variable `${...}` / `$VAR`
    if (ch === "$") {
      if (src[i + 1] === "(") {
        pushPiece(out, "tok-kw", "$(");
        subshellDepth++;
        atCommandStart = true;
        i += 2;
        continue;
      }
      if (src[i + 1] === "'") {
        // ANSI-C $'...\n...' string
        let j = i + 2;
        while (j < src.length && src[j] !== "'") {
          if (src[j] === "\\") j += 2;
          else j++;
        }
        if (j < src.length) j++;
        pushPiece(out, "tok-str", src.slice(i, j));
        atCommandStart = false;
        i = j;
        continue;
      }
      if (src[i + 1] === "{") {
        const close = src.indexOf("}", i + 2);
        if (close > i) {
          pushPiece(out, "tok-kw", "${");
          pushPiece(out, "tok-var", src.slice(i + 2, close));
          pushPiece(out, "tok-kw", "}");
          atCommandStart = false;
          i = close + 1;
          continue;
        }
      }
      const m = src.slice(i).match(/^\$[A-Za-z_][A-Za-z0-9_]*|^\$[@*#?$!0-9-]/);
      if (m) {
        pushPiece(out, "tok-var", m[0]);
        atCommandStart = false;
        i += m[0].length;
        continue;
      }
    }

    // Variable assignment at command start: `RESPONSE=`
    if (atCommandStart) {
      const assign = src.slice(i).match(/^([A-Za-z_][A-Za-z0-9_]*)(=)/);
      if (assign) {
        pushPiece(out, "tok-var", assign[1]);
        pushPiece(out, "tok-op", "=");
        i += assign[0].length;
        atCommandStart = false;
        continue;
      }
    }

    // Shell operators (`|`, `||`, `&&`, `;`) -> Pierre Dark #08c0ef cyan (`;` as punct)
    if (ch === "|" || ch === ";" || ch === "&") {
      const two = src.slice(i, i + 2);
      if (two === "||" || two === "&&" || two === "|&") {
        pushPiece(out, "tok-op", two);
        i += 2;
      } else {
        pushPiece(out, ch === ";" ? "tok-punct" : "tok-op", ch);
        i++;
      }
      atCommandStart = true;
      continue;
    }

    if (ch === "(" || ch === ")") {
      if (ch === ")" && subshellDepth > 0) {
        subshellDepth--;
        pushPiece(out, "tok-kw", ")");
      } else {
        pushPiece(out, "tok-punct", ch);
      }
      if (ch === "(") atCommandStart = true;
      i++;
      continue;
    }

    // Redirections
    const redir = src.slice(i).match(/^(?:\d*>>?|\d*<<-?|\d*>&\d*)/);
    if (redir) {
      pushPiece(out, "tok-op", redir[0]);
      i += redir[0].length;
      atCommandStart = false;
      continue;
    }

    // Flags `-H`, `-sS`, `--data-binary`, `--form-string` -> Pierre Dark #ff855e / #ff678d
    if (
      ch === "-" &&
      (i === 0 || /[\s(]/.test(src[i - 1])) &&
      /[A-Za-z0-9-]/.test(src[i + 1] || "")
    ) {
      const m = src.slice(i).match(/^--?[A-Za-z0-9][\w-]*/);
      if (m) {
        pushPiece(out, "tok-tag", m[0]);
        i += m[0].length;
        if (src[i] === "=") {
          pushPiece(out, "tok-op", "=");
          i++;
        }
        atCommandStart = false;
        continue;
      }
    }

    // Word / command / argument
    const word = src.slice(i).match(/^[^\s'"`$\\|;&()<>]+/);
    if (word) {
      const w = word[0];
      if (BASH_CONTROL.has(w)) {
        pushPiece(out, "tok-kw", w);
        atCommandStart = w === "then" || w === "do" || w === "else" || w === "elif";
      } else if (atCommandStart || BASH_BUILTINS.has(w)) {
        // Commands (`curl`, `printf`, `jq`) -> Pierre Dark #9d6afb violet!
        pushPiece(out, "tok-fn", w);
        atCommandStart = false;
      } else if (/^\d+$/.test(w)) {
        pushPiece(out, "tok-num", w);
        atCommandStart = false;
      } else {
        // Unquoted shell arguments (`studio.cookies`, `POST`, `https://...`) -> Pierre Dark #ffa359 orange!
        pushPiece(out, "tok-var", w);
        atCommandStart = false;
      }
      i += w.length;
      continue;
    }

    pushPiece(out, null, ch);
    i++;
  }
  return out;
}

const SQL_KEYWORDS = new Set([
  "select",
  "from",
  "where",
  "case",
  "when",
  "then",
  "else",
  "end",
  "as",
  "join",
  "inner",
  "left",
  "right",
  "full",
  "outer",
  "cross",
  "on",
  "using",
  "group",
  "by",
  "order",
  "asc",
  "desc",
  "having",
  "limit",
  "offset",
  "union",
  "all",
  "distinct",
  "insert",
  "into",
  "values",
  "update",
  "set",
  "delete",
  "returning",
  "create",
  "alter",
  "drop",
  "table",
  "index",
  "view",
  "with",
  "recursive",
  "over",
  "partition",
]);

const SQL_OPERATOR_KEYWORDS = new Set([
  "and",
  "or",
  "not",
  "exists",
  "in",
  "is",
  "between",
  "like",
  "ilike",
  "similar",
  "to",
  "cast",
]);

const SQL_LITERALS = new Set(["null", "true", "false"]);

function tokenizeSql(src: string): TokenPiece[] {
  const out: TokenPiece[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "-" && src[i + 1] === "-") {
      const nl = src.indexOf("\n", i);
      const end = nl < 0 ? src.length : nl;
      pushPiece(out, "tok-cm", src.slice(i, end));
      i = end;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      const close = src.indexOf("*/", i + 2);
      const end = close < 0 ? src.length : close + 2;
      pushPiece(out, "tok-cm", src.slice(i, end));
      i = end;
      continue;
    }
    if (ch === "'") {
      // Guard against dangling SQL-injection break-out quotes (e.g. `');\nSELECT pg_sleep(2)...`):
      // only consume `'...'` when a matching closing `'` exists on the same line.
      let j = i + 1;
      let closedOnLine = false;
      while (j < src.length && src[j] !== "\n") {
        if (src[j] === "'" && src[j + 1] === "'") {
          j += 2;
          continue;
        }
        if (src[j] === "'") {
          j++;
          closedOnLine = true;
          break;
        }
        j++;
      }
      if (closedOnLine) {
        pushPiece(out, "tok-str", src.slice(i, j));
        i = j;
      } else {
        // Dangling injection quote (`');`): only color the quote so `);` and subsequent statements tokenize normally
        pushPiece(out, "tok-str", "'");
        i += 1;
      }
      continue;
    }
    // PostgreSQL type cast `::text`
    if (ch === ":" && src[i + 1] === ":") {
      const cast = src.slice(i + 2).match(/^[A-Za-z_][A-Za-z0-9_]*/);
      pushPiece(out, "tok-op", "::");
      i += 2;
      if (cast) {
        pushPiece(out, "tok-type", cast[0]);
        i += cast[0].length;
      }
      continue;
    }
    // Template placeholder `<condition>` in SQL examples
    if (ch === "<") {
      const ph = src.slice(i).match(/^<[A-Za-z_][A-Za-z0-9_-]*>/);
      if (ph) {
        pushPiece(out, "tok-var", ph[0]);
        i += ph[0].length;
        continue;
      }
    }
    const num = src.slice(i).match(/^\b\d+(?:\.\d+)?\b/);
    if (num && (i === 0 || !/[A-Za-z0-9_]/.test(src[i - 1]))) {
      pushPiece(out, "tok-num", num[0]);
      i += num[0].length;
      continue;
    }
    const id = src.slice(i).match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (id) {
      const word = id[0];
      const lower = word.toLowerCase();
      const nextCh = src[i + word.length];
      if (SQL_OPERATOR_KEYWORDS.has(lower)) {
        pushPiece(out, "tok-op", word);
      } else if (SQL_LITERALS.has(lower)) {
        pushPiece(out, "tok-num", word);
      } else if (SQL_KEYWORDS.has(lower)) {
        pushPiece(out, "tok-kw", word);
      } else if (nextCh === "(") {
        pushPiece(out, "tok-fn", word);
      } else {
        pushPiece(out, "tok-var", word);
      }
      i += word.length;
      continue;
    }
    if ("(),;".includes(ch)) {
      pushPiece(out, "tok-punct", ch);
      i++;
      continue;
    }
    if ("=<>!|+-*/%".includes(ch)) {
      pushPiece(out, "tok-op", ch);
      i++;
      continue;
    }
    pushPiece(out, null, ch);
    i++;
  }
  return out;
}

function tokenizeJson(src: string): TokenPiece[] {
  const out: TokenPiece[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i);
      const end = nl < 0 ? src.length : nl;
      pushPiece(out, "tok-cm", src.slice(i, end));
      i = end;
      continue;
    }
    if (ch === '"') {
      let j = i + 1;
      while (j < src.length) {
        if (src[j] === "\\") {
          j += 2;
          continue;
        }
        if (src[j] === '"') {
          j++;
          break;
        }
        j++;
      }
      let k = j;
      while (k < src.length && (src[k] === " " || src[k] === "\t")) k++;
      const isKey = src[k] === ":";
      // Pierre Dark: JSON keys are #ff855e (`tok-tag`), string values are #5ecc71 (`tok-str`)
      pushPiece(out, isKey ? "tok-tag" : "tok-str", src.slice(i, j));
      i = j;
      continue;
    }
    const lit = src.slice(i).match(/^(?:true|false|null)\b|^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/);
    if (lit && (i === 0 || !/[A-Za-z0-9_]/.test(src[i - 1]))) {
      pushPiece(out, "tok-num", lit[0]);
      i += lit[0].length;
      continue;
    }
    if ("{}[]:,".includes(ch)) {
      pushPiece(out, "tok-punct", ch);
      i++;
      continue;
    }
    pushPiece(out, null, ch);
    i++;
  }
  return out;
}

function tokenizeHttp(src: string): TokenPiece[] {
  const out: TokenPiece[] = [];
  const blankIdx = src.indexOf("\n\n");
  const headPart = blankIdx >= 0 ? src.slice(0, blankIdx) : src;
  const bodyPart = blankIdx >= 0 ? src.slice(blankIdx + 2) : "";
  const lines = headPart.split("\n");

  lines.forEach((line, idx) => {
    if (idx > 0) pushPiece(out, null, "\n");
    if (idx === 0) {
      const statusMatch = line.match(/^(HTTP)(\/)([\d.]+)(\s+)(\d{3})(.*)$/i);
      if (statusMatch) {
        pushPiece(out, "tok-kw", statusMatch[1]);
        pushPiece(out, "tok-op", statusMatch[2]);
        pushPiece(out, "tok-num", statusMatch[3]);
        pushPiece(out, null, statusMatch[4]);
        pushPiece(out, "tok-num", statusMatch[5]);
        pushPiece(out, "tok-str", statusMatch[6]);
        return;
      }
      const reqMatch = line.match(
        /^(GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS|CONNECT|TRACE)(\s+)(\S+)(\s+HTTP\/[\d.]+)?$/i,
      );
      if (reqMatch) {
        pushPiece(out, "tok-kw", reqMatch[1]);
        pushPiece(out, null, reqMatch[2]);
        pushPiece(out, "tok-var", reqMatch[3]);
        if (reqMatch[4]) pushPiece(out, "tok-num", reqMatch[4]);
        return;
      }
    }
    const colon = line.indexOf(":");
    if (colon > 0) {
      pushPiece(out, "tok-tag", line.slice(0, colon));
      pushPiece(out, "tok-punct", ":");
      pushPiece(out, "tok-str", line.slice(colon + 1));
    } else {
      pushPiece(out, null, line);
    }
  });

  if (blankIdx >= 0) {
    pushPiece(out, null, "\n\n");
    const trimmedBody = bodyPart.trimStart();
    if (trimmedBody.startsWith("{") || trimmedBody.startsWith("[")) {
      out.push(...tokenizeJson(bodyPart));
    } else if (trimmedBody.startsWith("<")) {
      out.push(...tokenizeHtml(bodyPart));
    } else {
      pushPiece(out, null, bodyPart);
    }
  }
  return out;
}

const CODE_KW_BY_GRAMMAR: Record<string, Set<string>> = {
  js: new Set([
    "import",
    "export",
    "from",
    "default",
    "function",
    "return",
    "const",
    "let",
    "var",
    "async",
    "await",
    "if",
    "else",
    "for",
    "while",
    "do",
    "switch",
    "case",
    "break",
    "continue",
    "try",
    "catch",
    "finally",
    "throw",
    "new",
    "class",
    "extends",
    "implements",
    "interface",
    "type",
    "enum",
    "namespace",
    "readonly",
    "private",
    "protected",
    "public",
    "static",
    "typeof",
    "instanceof",
    "in",
    "of",
    "void",
    "delete",
    "yield",
    "as",
    "satisfies",
  ]),
  python: new Set([
    "import",
    "from",
    "as",
    "def",
    "return",
    "async",
    "await",
    "if",
    "elif",
    "else",
    "for",
    "while",
    "break",
    "continue",
    "try",
    "except",
    "finally",
    "raise",
    "with",
    "class",
    "lambda",
    "yield",
    "pass",
    "in",
    "is",
    "not",
    "and",
    "or",
    "global",
    "nonlocal",
    "assert",
    "del",
    "match",
    "case",
  ]),
  rust: new Set([
    "pub",
    "fn",
    "let",
    "mut",
    "const",
    "static",
    "struct",
    "enum",
    "impl",
    "trait",
    "type",
    "use",
    "mod",
    "crate",
    "super",
    "self",
    "Self",
    "where",
    "for",
    "in",
    "while",
    "loop",
    "if",
    "else",
    "match",
    "return",
    "break",
    "continue",
    "async",
    "await",
    "move",
    "ref",
    "unsafe",
    "extern",
    "dyn",
    "as",
  ]),
  go: new Set([
    "package",
    "import",
    "func",
    "return",
    "var",
    "const",
    "type",
    "struct",
    "interface",
    "map",
    "chan",
    "go",
    "defer",
    "select",
    "if",
    "else",
    "for",
    "range",
    "switch",
    "case",
    "default",
    "break",
    "continue",
    "fallthrough",
  ]),
};

const CODE_LITERALS = new Set([
  "true",
  "false",
  "null",
  "undefined",
  "None",
  "True",
  "False",
  "nil",
  "this",
]);

function tokenizeGeneralCode(
  src: string,
  grammar: "js" | "ts" | "python" | "rust" | "go" | "clike" | "css",
): TokenPiece[] {
  const out: TokenPiece[] = [];
  const kwSet =
    grammar === "ts" || grammar === "clike" || grammar === "css"
      ? CODE_KW_BY_GRAMMAR.js
      : CODE_KW_BY_GRAMMAR[grammar] || CODE_KW_BY_GRAMMAR.js;
  const hashComments = grammar === "python";
  let i = 0;

  while (i < src.length) {
    const ch = src[i];

    if (!hashComments && ch === "/" && src[i + 1] === "/") {
      const nl = src.indexOf("\n", i);
      const end = nl < 0 ? src.length : nl;
      pushPiece(out, "tok-cm", src.slice(i, end));
      i = end;
      continue;
    }
    if (ch === "/" && src[i + 1] === "*") {
      const close = src.indexOf("*/", i + 2);
      const end = close < 0 ? src.length : close + 2;
      pushPiece(out, "tok-cm", src.slice(i, end));
      i = end;
      continue;
    }
    if (hashComments && ch === "#") {
      const nl = src.indexOf("\n", i);
      const end = nl < 0 ? src.length : nl;
      pushPiece(out, "tok-cm", src.slice(i, end));
      i = end;
      continue;
    }

    // Python triple quotes
    if (
      hashComments &&
      (src.startsWith('"""', i) || src.startsWith("'''", i))
    ) {
      const delim = src.slice(i, i + 3);
      const close = src.indexOf(delim, i + 3);
      const end = close < 0 ? src.length : close + 3;
      pushPiece(out, "tok-str", src.slice(i, end));
      i = end;
      continue;
    }

    // Strings
    if (ch === '"' || ch === "'" || (ch === "`" && (grammar === "js" || grammar === "ts"))) {
      // Rust lifetime `'a` vs char `'x'`
      if (
        grammar === "rust" &&
        ch === "'" &&
        /[A-Za-z_]/.test(src[i + 1] || "") &&
        src[i + 2] !== "'"
      ) {
        const lt = src.slice(i).match(/^'[A-Za-z_][A-Za-z0-9_]*/);
        if (lt) {
          pushPiece(out, "tok-var", lt[0]);
          i += lt[0].length;
          continue;
        }
      }
      let j = i + 1;
      while (j < src.length) {
        if (src[j] === "\\") {
          j += 2;
          continue;
        }
        if (src[j] === ch) {
          j++;
          break;
        }
        if (ch !== "`" && src[j] === "\n") break;
        j++;
      }
      pushPiece(out, "tok-str", src.slice(i, j));
      i = j;
      continue;
    }

    // Numbers
    const num = src
      .slice(i)
      .match(/^(?:0x[0-9a-fA-F_]+|0b[01_]+|\d+(?:_\d+)*(?:\.\d+)?(?:[eE][+-]?\d+)?)/);
    if (num && (i === 0 || !/[A-Za-z0-9_$]/.test(src[i - 1]))) {
      pushPiece(out, "tok-num", num[0]);
      i += num[0].length;
      continue;
    }

    // Identifiers
    const id = src.slice(i).match(/^[A-Za-z_$][A-Za-z0-9_$]*/);
    if (id) {
      const word = id[0];
      const prevCh = i > 0 ? src[i - 1] : "";
      let k = i + word.length;
      while (k < src.length && (src[k] === " " || src[k] === "\t")) k++;
      const nextCh = src[k];

      if (prevCh !== "." && (word === "this" || word === "self" || word === "super")) {
        pushPiece(out, "tok-self", word);
      } else if (prevCh !== "." && kwSet.has(word)) {
        pushPiece(out, "tok-kw", word);
      } else if (prevCh !== "." && CODE_LITERALS.has(word)) {
        pushPiece(out, "tok-num", word);
      } else if (nextCh === "(") {
        pushPiece(out, "tok-fn", word);
      } else if (/^[A-Z]/.test(word)) {
        pushPiece(out, "tok-type", word);
      } else {
        pushPiece(out, "tok-var", word);
      }
      i += word.length;
      continue;
    }

    if ("{}[]();,.".includes(ch)) {
      pushPiece(out, "tok-punct", ch);
      i++;
      continue;
    }
    if ("=+-*/%<>!&|^~?:".includes(ch)) {
      pushPiece(out, "tok-op", ch);
      i++;
      continue;
    }

    pushPiece(out, null, ch);
    i++;
  }
  return out;
}

function tokenizeHtml(src: string): TokenPiece[] {
  const out: TokenPiece[] = [];
  let i = 0;

  while (i < src.length) {
    if (src.startsWith("<!--", i)) {
      const close = src.indexOf("-->", i + 4);
      const end = close < 0 ? src.length : close + 3;
      pushPiece(out, "tok-cm", src.slice(i, end));
      i = end;
      continue;
    }

    if (src[i] === "<" && /[!/A-Za-z?]/.test(src[i + 1] || "")) {
      const tagOpen = src.slice(i).match(/^(<\/?)([!A-Za-z][A-Za-z0-9:-]*)/);
      if (tagOpen) {
        const isClosing = tagOpen[1] === "</";
        const tagName = tagOpen[2];
        const lowerTag = tagName.toLowerCase();
        pushPiece(out, "tok-punct", tagOpen[1]);
        pushPiece(out, "tok-tag", tagName);
        i += tagOpen[0].length;

        // Scan attributes until `>`
        while (i < src.length && src[i] !== ">") {
          if (src[i] === "/" && src[i + 1] === ">") {
            pushPiece(out, "tok-punct", "/>");
            i += 2;
            break;
          }
          if (src[i] === '"' || src[i] === "'") {
            const q = src[i];
            let j = i + 1;
            while (j < src.length && src[j] !== q) j++;
            if (j < src.length) j++;
            pushPiece(out, "tok-str", src.slice(i, j));
            i = j;
            continue;
          }
          if (src[i] === "=") {
            pushPiece(out, "tok-punct", "=");
            i++;
            continue;
          }
          const attr = src.slice(i).match(/^[A-Za-z_:][A-Za-z0-9_.:-]*/);
          if (attr) {
            pushPiece(out, "tok-attr", attr[0]);
            i += attr[0].length;
            continue;
          }
          pushPiece(out, null, src[i]);
          i++;
        }
        let selfClosed = false;
        if (i < src.length && src[i] === ">") {
          selfClosed = src[i - 1] === "/";
          pushPiece(out, "tok-punct", ">");
          i++;
        }

        // Highlight embedded <script>...</script> as JS and <style>...</style> as CSS!
        if (!isClosing && !selfClosed && (lowerTag === "script" || lowerTag === "style")) {
          const closeRe = new RegExp(`</${lowerTag}\\s*>`, "i");
          const match = closeRe.exec(src.slice(i));
          const innerEnd = match ? i + match.index : src.length;
          const inner = src.slice(i, innerEnd);
          if (inner) {
            out.push(
              ...tokenizeGeneralCode(inner, lowerTag === "script" ? "js" : "css"),
            );
          }
          i = innerEnd;
        }
        continue;
      }
    }

    const nextLt = src.indexOf("<", i + 1);
    const end = nextLt < 0 ? src.length : nextLt;
    pushPiece(out, null, src.slice(i, end));
    i = end;
  }
  return out;
}

function tokenizeYamlOrToml(src: string): TokenPiece[] {
  const out: TokenPiece[] = [];
  const lines = src.split("\n");
  lines.forEach((line, idx) => {
    if (idx > 0) pushPiece(out, null, "\n");
    if (/^\s*#/.test(line)) {
      pushPiece(out, "tok-cm", line);
      return;
    }
    const sec = line.match(/^(\s*\[+)([^\]]+)(\]+\s*)$/);
    if (sec) {
      pushPiece(out, "tok-punct", sec[1]);
      pushPiece(out, "tok-var", sec[2]);
      pushPiece(out, "tok-punct", sec[3]);
      return;
    }
    const kv = line.match(/^(\s*(?:-\s+)?)([A-Za-z0-9_.-]+|"[^"]+")(\s*[:=]\s*)(.*)$/);
    if (kv) {
      if (kv[1]) pushPiece(out, "tok-punct", kv[1]);
      pushPiece(out, "tok-tag", kv[2]);
      pushPiece(out, "tok-punct", kv[3]);
      const val = kv[4];
      if (/^(?:true|false|null|~\s*|-?\d+(?:\.\d+)?)$/i.test(val.trim())) {
        pushPiece(out, "tok-num", val);
      } else {
        pushPiece(out, "tok-str", val);
      }
      return;
    }
    pushPiece(out, null, line);
  });
  return out;
}

function tokenizeDiff(src: string): TokenPiece[] {
  const out: TokenPiece[] = [];
  const lines = src.split("\n");
  lines.forEach((line, idx) => {
    if (idx > 0) pushPiece(out, null, "\n");
    if (line.startsWith("+++") || line.startsWith("---")) {
      pushPiece(out, "tok-fn", line);
    } else if (line.startsWith("@@")) {
      pushPiece(out, "tok-const", line);
    } else if (line.startsWith("+")) {
      pushPiece(out, "tok-add", line);
    } else if (line.startsWith("-")) {
      pushPiece(out, "tok-del", line);
    } else {
      pushPiece(out, null, line);
    }
  });
  return out;
}

function tokenizeMarkdownSource(src: string): TokenPiece[] {
  const out: TokenPiece[] = [];
  const lines = src.split("\n");
  lines.forEach((line, idx) => {
    if (idx > 0) pushPiece(out, null, "\n");
    if (/^\s*#{1,6}\s/.test(line)) {
      pushPiece(out, "tok-tag", line);
    } else if (/^\s*(?:```|~~~)/.test(line)) {
      pushPiece(out, "tok-str", line);
    } else if (/^\s*>/.test(line)) {
      pushPiece(out, "tok-cm", line);
    } else {
      pushPiece(out, null, line);
    }
  });
  return out;
}

function tokenizeDockerfile(src: string): TokenPiece[] {
  const out: TokenPiece[] = [];
  const lines = src.split("\n");
  lines.forEach((line, idx) => {
    if (idx > 0) pushPiece(out, null, "\n");
    if (/^\s*#/.test(line)) {
      pushPiece(out, "tok-cm", line);
      return;
    }
    const inst = line.match(
      /^(\s*)(FROM|RUN|CMD|LABEL|EXPOSE|ENV|ADD|COPY|ENTRYPOINT|VOLUME|USER|WORKDIR|ARG|HEALTHCHECK|SHELL)\b(.*)$/i,
    );
    if (inst) {
      if (inst[1]) pushPiece(out, null, inst[1]);
      pushPiece(out, "tok-kw", inst[2]);
      out.push(...tokenizeBash(inst[3]));
      return;
    }
    out.push(...tokenizeBash(line));
  });
  return out;
}

export function highlightCodeBlock(code: string, grammar: GrammarId): ReactNode {
  if (!code || grammar === "text" || code.length > MAX_HIGHLIGHT_CHARS) {
    return code;
  }
  const cacheKey = `${grammar}\0${code}`;
  const hit = highlightCache.get(cacheKey);
  if (hit !== undefined) return hit;

  let pieces: TokenPiece[];
  switch (grammar) {
    case "bash":
      pieces = tokenizeBash(code);
      break;
    case "sql":
      pieces = tokenizeSql(code);
      break;
    case "json":
      pieces = tokenizeJson(code);
      break;
    case "http":
      pieces = tokenizeHttp(code);
      break;
    case "html":
      pieces = tokenizeHtml(code);
      break;
    case "yaml":
    case "toml":
      pieces = tokenizeYamlOrToml(code);
      break;
    case "diff":
      pieces = tokenizeDiff(code);
      break;
    case "markdown":
      pieces = tokenizeMarkdownSource(code);
      break;
    case "dockerfile":
      pieces = tokenizeDockerfile(code);
      break;
    case "css":
    case "js":
    case "ts":
    case "python":
    case "rust":
    case "go":
    case "clike":
      pieces = tokenizeGeneralCode(code, grammar);
      break;
    default:
      return code;
  }

  const rendered = piecesToNodes(pieces);
  if (highlightCache.size >= MAX_CACHE_SIZE) {
    const oldest = highlightCache.keys().next().value;
    if (oldest !== undefined) highlightCache.delete(oldest);
  }
  highlightCache.set(cacheKey, rendered);
  return rendered;
}
