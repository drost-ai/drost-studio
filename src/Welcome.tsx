import { ArrowUpRight, BookOpen, ChevronDown, X } from "lucide-react";
import { updatePreferences, usePreferences } from "./preferences";

/** First-run help shares the launch heading row. It never gates setup. */
export function Welcome({ onModels }: { onModels?: () => void }) {
  const { welcomeDismissed } = usePreferences();
  if (welcomeDismissed) return null;
  return (
    <aside className="launch-welcome" aria-label="Welcome to Drost Studio">
      <details>
        <summary>
          <BookOpen size={14} /> First session guide <ChevronDown size={13} />
        </summary>
        <StartGuide />
      </details>
      {onModels && (
        <button type="button" onClick={onModels}>
          Configure models <ArrowUpRight size={13} />
        </button>
      )}
      <button
        type="button"
        className="icon"
        aria-label="Dismiss welcome guide"
        onClick={() => updatePreferences({ welcomeDismissed: true })}
      >
        <X size={14} />
      </button>
    </aside>
  );
}

export function StartGuide() {
  return (
    <ol className="start-guide">
      <li>
        Choose Red for an authorized assessment, Blue to review events, or
        Coding to work in a local folder.
      </li>
      <li>
        Check the provider before sharing data. Offline diagnostic checks the
        runtime without a model. Manage providers in Settings → Models.
      </li>
      <li>
        Review scope and permissions before starting. Coding waits for your
        first message. Check tool requests before approving them.
      </li>
    </ol>
  );
}
