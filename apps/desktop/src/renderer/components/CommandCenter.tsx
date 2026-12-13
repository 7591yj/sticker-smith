import {
  Fragment,
  createContext,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  agentCommand,
  emojiSettingsCommand,
  workspaceShortcuts,
} from "../../shortcuts";
import Dialog from "@mui/material/Dialog";
import Search from "@mui/icons-material/Search";
import FolderOutlined from "@mui/icons-material/FolderOutlined";
import Telegram from "@mui/icons-material/Telegram";
import KeyboardOutlined from "@mui/icons-material/KeyboardOutlined";
import { packMatcher } from "./library/libraryPackGroups";
import type { StickerPack } from "@sticker-smith/shared";

const sections = ["Workspace", "Active pack", "Stickers", "Packs"] as const;
type Section = (typeof sections)[number];
type Command = {
  label: string;
  shortcut?: string;
  menuId?: typeof agentCommand | typeof emojiSettingsCommand;
  run?: () => void;
  pack?: StickerPack;
};

export function shortcutLabel(shortcut: string) {
  if (shortcut === "delete") return "⌫ / Del";
  if (shortcut === "escape") return "Esc";
  const mac =
    typeof navigator !== "undefined" && navigator.platform?.includes("Mac");
  const key = shortcut.split("+").at(-1)!.toUpperCase();
  if (shortcut.startsWith("shift+"))
    return mac ? "⇧⌘" + key : "Ctrl+Shift+" + key;
  return mac ? "⌘" + key : "Ctrl+" + key;
}

// Each mounted panel owns its commands. Only the open palette subscribes to changes.
function createCommands() {
  const groups = new Map<string, (Command & { section: Section })[]>();
  const listeners = new Set<() => void>();
  let snapshot: (Command & { section: Section })[] = [];
  function refresh() {
    snapshot = Array.from(groups.values())
      .flat()
      .filter((command) => command.run);
    listeners.forEach((listener) => listener());
  }
  return {
    read: () => snapshot,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    register(id: string, section: Section, commands: Command[]) {
      groups.set(
        id,
        commands.map((command) => ({
          ...command,
          section: command.pack ? "Packs" : section,
        })),
      );
      refresh();
      return () => {
        groups.delete(id);
        refresh();
      };
    },
  };
}
const Commands = createContext<ReturnType<typeof createCommands> | null>(null);

export function useCommands(section: Section, commands: Command[]) {
  const store = useContext(Commands);
  const id = useId();
  useLayoutEffect(
    () => store?.register(id, section, commands),
    [store, id, section, commands],
  );
}

function Palette({
  store,
  close,
}: {
  store: ReturnType<typeof createCommands>;
  close: () => void;
}) {
  const commands = useSyncExternalStore(store.subscribe, store.read);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const needle = query.trim().toLowerCase();
  const matchPack = packMatcher(query);
  const matches = commands
    .filter(({ pack, label }) =>
      pack ? matchPack(pack) : label.toLowerCase().includes(needle),
    )
    .sort((a, b) => sections.indexOf(a.section) - sections.indexOf(b.section));
  const selected = Math.min(index, matches.length - 1);
  useEffect(() => {
    if (!list.current) return;
    if (selected === 0) list.current.scrollTop = 0;
    else
      list.current
        .querySelector('[aria-selected="true"]')
        ?.scrollIntoView?.({ block: "nearest" });
  }, [selected, query]);
  function execute(command: Command) {
    close();
    command.run?.();
  }
  return (
    <Dialog
      open
      onClose={close}
      slotProps={{ paper: { "aria-label": "Commands and packs" } }}
      fullWidth
      maxWidth="sm"
      transitionDuration={0}
      sx={{ "& .MuiDialog-container": { alignItems: "flex-start", pt: "9vh" } }}
    >
      <div className="command-input">
        <Search />
        <input
          autoFocus
          role="combobox"
          aria-label="Search commands and packs"
          aria-controls="command-list"
          aria-expanded
          aria-autocomplete="list"
          aria-activedescendant={
            selected >= 0 ? "command-" + selected : undefined
          }
          placeholder="Search commands, packs or Telegram links"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === "Enter" && matches[selected]) {
              e.preventDefault();
              execute(matches[selected]);
            }
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              if (matches.length)
                setIndex(
                  (selected +
                    (e.key === "ArrowDown" ? 1 : -1) +
                    matches.length) %
                    matches.length,
                );
            }
          }}
        />
        <button onClick={close} aria-label="Close commands">
          <kbd>Esc</kbd>
        </button>
      </div>
      <div ref={list} role="listbox" aria-label="Results" id="command-list">
        {matches.map((command, i) => {
          const { label, pack, shortcut, section } = command;
          return (
            <Fragment key={pack ? "pack-" + pack.id : label}>
              {matches[i - 1]?.section !== section && (
                <div className="command-heading" role="presentation">
                  {section}
                </div>
              )}
              <div
                role="option"
                onMouseMove={() => setIndex(i)}
                aria-selected={selected === i}
                id={"command-" + i}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => execute(command)}
              >
                {pack && (pack.telegram ? <Telegram /> : <FolderOutlined />)}
                <span>{label}</span>
                {pack && (
                  <small>
                    {pack.telegram?.shortName ??
                      pack.publication?.shortName ??
                      "Local draft"}
                  </small>
                )}
                {shortcut && <kbd>{shortcutLabel(shortcut)}</kbd>}
              </div>
            </Fragment>
          );
        })}
      </div>
      {!matches.length && (
        <p className="no-commands">No matches. Try a pack name or action.</p>
      )}
      <footer className="command-help">
        <span>↑ ↓ Navigate</span>
        <span>↵ Run</span>
        <span>Esc Close</span>
        <span>? Keyboard shortcuts</span>
      </footer>
    </Dialog>
  );
}

const gridShortcuts = [
  ["Arrows", "Move selection"],
  ["Shift + Arrows", "Extend selection"],
  [
    typeof navigator !== "undefined" && navigator.platform?.includes("Mac")
      ? "⌥ + Arrows"
      : "Alt + Arrows",
    "Reorder in pack order",
  ],
  ["Enter", "Inspect sticker"],
  ["Delete / ⌫", "Confirm removal"],
  ["Esc", "Clear selection"],
];

function KeyboardGuide({ close }: { close: () => void }) {
  return (
    <Dialog
      open
      onClose={close}
      aria-labelledby="guide-title"
      fullWidth
      maxWidth="sm"
    >
      <header className="command-input">
        <KeyboardOutlined />
        <strong id="guide-title">Keyboard shortcuts</strong>
        <button aria-label="Close shortcuts" onClick={close}>
          <kbd>Esc</kbd>
        </button>
      </header>
      <div className="shortcut-guide">
        <section>
          <h3>Workspace</h3>
          {Object.entries(workspaceShortcuts).map(([key, label]) => (
            <div key={key}>
              <span>
                {key === "b"
                  ? "Show / hide sidebar"
                  : key === "i"
                    ? "Show / hide inspector"
                    : label}
              </span>
              <kbd>
                {key === "/" ? "? or " : ""}
                {shortcutLabel(key)}
              </kbd>
            </div>
          ))}
        </section>
        <section>
          <h3>In the grid</h3>
          <p>
            With a sticker focused, use E for emoji, I for the inspector or / to
            search. No modifier key needed.
          </p>
          {gridShortcuts.map(([key, label]) => (
            <div key={key}>
              <span>{label}</span>
              <kbd>{key}</kbd>
            </div>
          ))}
        </section>
      </div>
    </Dialog>
  );
}

function allowedAtTarget(shortcut: string, target: HTMLElement | null) {
  if (
    ["k", "b", "i", "/", agentCommand, emojiSettingsCommand].includes(shortcut)
  )
    return true;
  return (
    !target?.isContentEditable &&
    !target?.closest('textarea,select,input:not([type=range]),[role="textbox"]')
  );
}

export function CommandCenter({ children }: { children: ReactNode }) {
  const [store] = useState(createCommands);
  const [panel, setPanel] = useState<"palette" | "guide" | null>(null);
  useLayoutEffect(
    () =>
      store.register("guide", "Workspace", [
        {
          label: workspaceShortcuts["/"],
          shortcut: "/",
          run: () => setPanel("guide"),
        },
      ]),
    [store],
  );
  useEffect(() => {
    function execute(shortcut: string, repeat = false) {
      if (panel === "palette" && shortcut === "k") {
        if (!repeat) setPanel(null);
        return true;
      }
      if (
        panel ||
        document.querySelector('[role="dialog"],[role="menu"],[role="listbox"]')
      )
        return false;
      if (shortcut === "k") {
        if (!repeat) setPanel("palette");
        return true;
      }
      const command = store
        .read()
        .find((item) => item.shortcut === shortcut || item.menuId === shortcut);
      if (!command) return false;
      if (!repeat) command.run?.();
      return true;
    }
    function onKey(e: KeyboardEvent) {
      if (e.defaultPrevented || e.isComposing || e.altKey) return;
      const modified = e.ctrlKey || e.metaKey;
      const key =
        modified && !/^[a-z]$/i.test(e.key) && /^Key[A-Z]$/.test(e.code)
          ? e.code.slice(3).toLowerCase()
          : e.key.toLowerCase();
      const target = e.target instanceof HTMLElement ? e.target : null;
      let shortcut: string;
      if (modified) {
        if (key.length !== 1) return;
        shortcut =
          e.ctrlKey && !e.shiftKey && key === "y"
            ? "shift+z"
            : (e.shiftKey ? "shift+" : "") + key;
        if (!allowedAtTarget(shortcut, target)) return;
      } else if (
        !allowedAtTarget("", target) ||
        target?.matches("input[type=range]")
      )
        return;
      else if (key === "?") shortcut = "/";
      else if (e.shiftKey || target?.closest(".library")) return;
      else if (key === "delete" || key === "backspace") {
        if (!target?.closest(".contact-sheet,.inspector,.grid-foot")) return;
        shortcut = "delete";
      } else if (key === "i" && target?.closest(".inspector")) shortcut = "i";
      else if (key === "escape") shortcut = "escape";
      else if (
        target?.closest(".contact-sheet") &&
        ["e", "i", "/"].includes(key)
      )
        shortcut = key === "/" ? "f" : key;
      else return;
      if (execute(shortcut, e.repeat)) e.preventDefault();
    }
    const unsubscribe = window.stickerSmith?.onMenuCommand?.((shortcut) => {
      const active = document.activeElement;
      if (
        !allowedAtTarget(
          shortcut,
          active instanceof HTMLElement ? active : null,
        )
      )
        return;
      execute(shortcut);
    });
    window.addEventListener("keydown", onKey);
    return () => {
      unsubscribe?.();
      window.removeEventListener("keydown", onKey);
    };
  }, [store, panel]);
  return (
    <Commands.Provider value={store}>
      {children}
      {panel === "palette" && (
        <Palette store={store} close={() => setPanel(null)} />
      )}
      {panel === "guide" && <KeyboardGuide close={() => setPanel(null)} />}
    </Commands.Provider>
  );
}
