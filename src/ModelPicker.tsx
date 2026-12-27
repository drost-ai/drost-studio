import { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  FlaskConical,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  Star,
} from "lucide-react";
import type { ModelChoice } from "./api";
import { DrostCodingMark } from "./DrostMarks";
import { rememberModel, toggleFavorite, usePreferences } from "./preferences";

export type SelectedModel = {
  routeVersion?: string;
  providerId: string;
  model: string;
  consent?: boolean;
};

export function resolveSelectedChoice(
  choices: ModelChoice[],
  current: SelectedModel | null,
  preferredRoleProviderId?: string | null,
): ModelChoice | null {
  if (!choices.length) return null;
  if (current?.providerId) {
    const exact = choices.find(
      (c) =>
        c.providerId === current.providerId &&
        (!current.model || c.model === current.model),
    );
    if (exact) return exact;
    const byProvider = choices.find((c) => c.providerId === current.providerId);
    if (byProvider) return byProvider;
  }
  if (preferredRoleProviderId) {
    const roleMatch = choices.find(
      (c) => c.providerId === preferredRoleProviderId,
    );
    if (roleMatch) return roleMatch;
  }
  return choices.find((c) => c.default) ?? choices[0];
}

export function ModelPicker({
  choices,
  current,
  preferredRoleProviderId,
  onPick,
  onOpenProvidersSettings,
  onRefresh,
  upward = false,
  compact = false,
}: {
  choices: ModelChoice[];
  current: SelectedModel | null;
  preferredRoleProviderId?: string | null;
  onPick: (selection: SelectedModel) => void;
  onOpenProvidersSettings?: () => void;
  onRefresh?: () => Promise<void>;
  upward?: boolean;
  compact?: boolean;
}) {
  const { favorites, recents, prices } = usePreferences();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const [consentTarget, setConsentTarget] = useState<ModelChoice | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) {
      setQuery("");
      setConsentTarget(null);
      return;
    }
    const onPointer = (e: PointerEvent) => {
      if (!boxRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("pointerdown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const resolved = useMemo(
    () => resolveSelectedChoice(choices, current, preferredRoleProviderId),
    [choices, current, preferredRoleProviderId],
  );

  const grouped = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = q
      ? choices.filter(
          (c) =>
            c.model.toLowerCase().includes(q) ||
            c.profile.toLowerCase().includes(q) ||
            c.protocol.toLowerCase().includes(q) ||
            c.source.toLowerCase().includes(q),
        )
      : choices;

    // Promote only choices still offered by the host. Never duplicate an option,
    // substitute a stale profile, or change the default model/consent path.
    const remaining = new Map(filtered.map((choice) => [choice.id, choice]));
    const take = (ids: string[]) =>
      ids.flatMap((id) => {
        const choice = remaining.get(id);
        if (!choice || choice.source === "offline") return [];
        remaining.delete(id);
        return [choice];
      });
    const starred = take(favorites);
    const recent = take(recents);
    const rest = [...remaining.values()];
    return [
      { key: "favorites", label: "Favorites", items: starred },
      { key: "recent", label: "Recent", items: recent },
      {
        key: "studio",
        label: "Studio Providers",
        items: rest.filter((c) => c.source === "studio"),
      },
      {
        key: "tess",
        label: "Tess Profiles",
        items: rest.filter((c) => c.source === "tess"),
      },
      {
        key: "offline",
        label: "Diagnostics",
        items: rest.filter((c) => c.source === "offline"),
      },
    ].filter((g) => g.items.length > 0);
  }, [choices, query, favorites, recents]);

  if (!resolved) return null;
  const stale =
    current &&
    (resolved.providerId !== current.providerId ||
      resolved.model !== current.model ||
      current.routeVersion !== resolved.routeVersion);
  const active = stale
    ? {
        ...resolved,
        providerId: "",
        source: "unavailable",
        model: "Reselect model",
        profile: "Destination changed",
      }
    : resolved;

  const select = (choice: ModelChoice) => {
    onPick({
      providerId: choice.providerId,
      model: choice.model,
      routeVersion: choice.routeVersion,
      consent: choice.requiresConsent,
    });
    if (choice.source !== "offline") rememberModel(choice.id);
    setOpen(false);
  };

  const chooseItem = (choice: ModelChoice) => {
    if (
      choice.requiresConsent &&
      !(
        current?.providerId === choice.providerId &&
        current?.model === choice.model &&
        current?.routeVersion === choice.routeVersion &&
        current?.consent
      )
    ) {
      setConsentTarget(choice);
      return;
    }
    select(choice);
  };

  return (
    <div ref={boxRef} className="mp-wrap">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={`Model: ${active.model} (${active.profile})`}
        onClick={() => setOpen(!open)}
        className={`mp-trigger ${compact ? "compact" : ""} ${open ? "open" : ""}`}
      >
        {active.source === "offline" ? (
          <FlaskConical size={13.5} className="muted" />
        ) : (
          <DrostCodingMark size={13.5} />
        )}
        <span className="truncate">
          {active.source === "offline" ? "Offline diagnostic" : active.model}
        </span>
        {!compact && active.source !== "offline" && (
          <small className="truncate">{active.profile}</small>
        )}
        {!compact && <ChevronDown size={13} className="muted" />}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Choose model provider"
          className={`mp-popover ${upward ? "upward" : ""}`}
        >
          <div className="mp-head split">
            <span>Model Provider</span>
            <div className="mp-head-actions">
              {onRefresh && (
                <button
                  type="button"
                  disabled={refreshing}
                  onClick={async () => {
                    setRefreshing(true);
                    try {
                      await onRefresh();
                    } finally {
                      setRefreshing(false);
                    }
                  }}
                >
                  <RefreshCw size={11} className={refreshing ? "spin" : ""} />
                  {refreshing ? "Refreshing" : "Refresh"}
                </button>
              )}
              {onOpenProvidersSettings && (
                <button
                  type="button"
                  className="teal"
                  onClick={() => {
                    setOpen(false);
                    onOpenProvidersSettings();
                  }}
                >
                  <Plus size={12} />
                  Add provider
                </button>
              )}
            </div>
          </div>

          {choices.length > 5 && (
            <div className="mp-search">
              <Search size={13} />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Filter models or profiles…"
                aria-label="Filter models"
              />
            </div>
          )}

          {consentTarget ? (
            <div className="mp-consent">
              <div className="mp-consent-title">
                <ShieldAlert size={15} className="Red" />
                <strong>Confirm access for {consentTarget.profile}</strong>
              </div>
              <p>
                {consentTarget.access === "codex"
                  ? "This profile authenticates using your existing local ~/.codex/auth.json token."
                  : "This profile uses unencrypted HTTP on a private LAN address. Prompts and credentials travel in plaintext."}
              </p>
              <div className="mp-consent-actions">
                <button type="button" onClick={() => setConsentTarget(null)}>
                  Back
                </button>
                <button
                  type="button"
                  className="primary"
                  onClick={() => select(consentTarget)}
                >
                  Allow &amp; Select
                </button>
              </div>
            </div>
          ) : (
            <div className="mp-list" role="listbox" aria-label="Models">
              {grouped.length === 0 && (
                <p className="caption empty">No matching models.</p>
              )}
              {grouped.map((group) => (
                <div key={group.key} className="mp-group">
                  <div className="mp-group-title">{group.label}</div>
                  {group.items.map((choice) => {
                    const selected =
                      choice.providerId === active.providerId &&
                      choice.model === active.model;
                    const starred = favorites.includes(choice.id);
                    const price = Object.hasOwn(prices, choice.model)
                      ? prices[choice.model]
                      : null;
                    const starLabel = `${starred ? "Unfavorite" : "Favorite"} ${choice.model} (${choice.profile})`;
                    return (
                      <div className="mp-choice" key={choice.id}>
                        <button
                          type="button"
                          role="option"
                          aria-selected={selected}
                          className={`mp-option ${selected ? "selected" : ""}`}
                          onClick={() => chooseItem(choice)}
                        >
                          <div className="grow truncate">
                            <div className="mp-option-model truncate">
                              {choice.source === "offline"
                                ? "Offline Diagnostic (no model)"
                                : choice.model}
                            </div>
                            <div className="mp-option-sub truncate">
                              {choice.profile} · {choice.protocol}
                              {choice.default ? " · default" : ""}
                              {choice.requiresConsent
                                ? ` · requires ${choice.access} consent`
                                : ""}
                            </div>
                            {price && (
                              <div
                                className="mp-option-sub truncate"
                                title="Local estimates in USD per million tokens"
                              >
                                ${price.input} in · ${price.output} out / 1M
                              </div>
                            )}
                          </div>
                          {selected && <Check size={14} className="teal" />}
                        </button>
                        {choice.source !== "offline" && (
                          <button
                            type="button"
                            className="mp-star"
                            aria-label={starLabel}
                            title={starLabel}
                            aria-pressed={starred}
                            onClick={() => toggleFavorite(choice.id)}
                          >
                            <Star
                              size={15}
                              fill={starred ? "currentColor" : "none"}
                            />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
